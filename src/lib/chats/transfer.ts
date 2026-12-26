/**
 * chats/transfer
 *
 * Exportar conversaciones a un .json e importarlas de vuelta. El archivo
 * lleva el texto de los documentos adjuntos, y no las imágenes, las claves,
 * la memoria ni los ajustes.
 *
 * Al importar, el archivo viene de afuera: se copia campo por campo lo que
 * valida, y ninguna ruta suya se usa como ruta.
 */

import {pick, types} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {ATTACHMENTS_DIR, deleteAttachments, fileTexts, MAX_TEXT_CHARS} from '../attachments';
import type {FileRef} from '../chat/types';
import type {GenerationStats} from '../turn/stats';
import {
  imagesOf,
  isStoredBlock,
  isStoredMessage,
  newSessionId,
  titleOf,
  trimToBudget,
  utf8Length,
  type SessionMeta,
  type StoredBlock,
  type StoredMessage,
} from './format';
import {addSession, loadSession} from './store';

const fs = ReactNativeBlobUtil.fs;
const APP = 'LocalMind';
const VERSION = 1;
/** El historial cabe en 2 MB; el resto son textos de documentos. */
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ─── Exportar ─── */

/** El contenido del .json con estas conversaciones. */
export async function exportChats(sessions: readonly SessionMeta[]): Promise<string> {
  const chats = [];
  for (const meta of sessions) {
    const state = loadSession(meta.id);
    if (!state) {
      continue;
    }
    const files = await fileTexts(state.blocks.flatMap(b => b.files?.map(f => f.path) ?? []));
    chats.push({
      ...meta,
      // JSON.stringify deja fuera lo que vale undefined.
      bytes: undefined,
      blocks: state.blocks.map(b => ({...b, images: undefined})),
      messages: state.messages.map(m => (m.role === 'user' ? {...m, images: undefined} : m)),
      files: Object.fromEntries(files),
    });
  }
  return JSON.stringify({app: APP, version: VERSION, chats});
}

/* ─── Importar ─── */

export interface ImportResult {
  added: number;
  /** Ya estaban en el historial. */
  repeated: number;
  /** No cabían en el tope del historial. */
  full: number;
  /** No validaron o no se pudieron guardar. */
  failed: number;
}

/** Abre el selector e importa el archivo. Null si se canceló; lanza si no sirve. */
export async function pickAndImportChats(): Promise<ImportResult | null> {
  let result;
  try {
    // Muchos gestores no reconocen el tipo de un .json: se ven todos. Con
    // `open` sale el selector de Android, el mismo del «guardar como»: el de
    // MIUI abre en «Recientes», que no muestra los .json.
    [result] = await pick({mode: 'open', type: [types.allFiles]});
  } catch {
    return null;
  }
  if (!result?.uri) {
    return null;
  }
  if ((result.size ?? 0) > MAX_IMPORT_BYTES) {
    throw new Error('el archivo pasa el tope');
  }
  return importChats(await fs.readFile(result.uri, 'utf8'));
}

/** Suma las conversaciones que quepan. Lanza si el texto no es una exportación. */
export async function importChats(text: string): Promise<ImportResult> {
  const data: unknown = JSON.parse(text);
  if (!isObject(data) || data.app !== APP || data.version !== VERSION || !Array.isArray(data.chats)) {
    throw new Error('no es una exportación de LocalMind');
  }
  const result: ImportResult = {added: 0, repeated: 0, full: 0, failed: 0};
  const chats = data.chats.map(readChat);
  // La más reciente primero: si no caben todas, quedan fuera las antiguas.
  chats.sort((a, b) => (b?.meta.updatedAt ?? 0) - (a?.meta.updatedAt ?? 0));
  for (const chat of chats) {
    result[chat ? await store(chat) : 'failed'] += 1;
  }
  console.info(
    `[importar] ${result.added} nuevas · ${result.repeated} repetidas · ${result.full} no caben · ${result.failed} con error`,
  );
  return result;
}

interface ImportedChat {
  meta: SessionMeta;
  json: string;
  blocks: StoredBlock[];
  /** Texto de cada documento, por su ruta nueva. */
  files: Map<string, string>;
}

async function store({meta, json, blocks, files}: ImportedChat): Promise<keyof ImportResult> {
  let outcome: keyof ImportResult = 'failed';
  try {
    await fs.mkdir(ATTACHMENTS_DIR).catch(() => {});
    const kept = new Set(imagesOf(blocks));
    for (const [path, text] of files) {
      if (kept.has(path)) {
        await fs.writeFile(path, text, 'utf8');
      }
    }
    outcome = addSession(meta, json);
  } catch (e) {
    console.warn(`[importar] no se pudo guardar una conversación: ${String(e)}`);
  }
  if (outcome !== 'added') {
    await deleteAttachments([...files.keys()]);
  }
  return outcome;
}

function readChat(value: unknown): ImportedChat | null {
  if (!isObject(value) || !Array.isArray(value.blocks) || !Array.isArray(value.messages)) {
    return null;
  }
  const texts = isObject(value.files) ? value.files : {};
  const files = new Map<string, string>();
  const paths = new Map<string, string>();
  /** La misma ruta del archivo da siempre la misma ruta nueva. */
  const readFiles = (refs: unknown): {files?: FileRef[]} => {
    const out = (Array.isArray(refs) ? refs : []).filter(isFileRef).map(ref => {
      let path = paths.get(ref.path);
      if (!path) {
        path = `${ATTACHMENTS_DIR}/${newSessionId()}-${paths.size}.txt`;
        paths.set(ref.path, path);
        const text = Object.hasOwn(texts, ref.path) ? texts[ref.path] : undefined;
        if (typeof text === 'string') {
          files.set(path, text.slice(0, MAX_TEXT_CHARS));
        }
      }
      return {
        name: ref.name,
        path,
        size: ref.size,
        kind: ref.kind,
        chars: ref.chars,
        ...(ref.truncated === true ? {truncated: true} : {}),
        ...(ref.summary === true ? {summary: true} : {}),
      };
    });
    return out.length > 0 ? {files: out} : {};
  };

  const messages = value.messages
    .filter(isStoredMessage)
    // Las instrucciones las pone la app: un archivo no puede traer las suyas.
    .filter(m => m.role !== 'system')
    .map((m): StoredMessage =>
      m.role === 'user'
        ? {role: 'user', content: m.content, ...(m.turn ? {turn: m.turn} : {}), ...readFiles(m.files)}
        : m,
    );
  const all = value.blocks.filter(isStoredBlock).map(b => ({...readBlock(b), ...readFiles(b.files)}));
  if (messages.length === 0 || all.length === 0) {
    return null;
  }

  const {json, blocks} = trimToBudget({blocks: all, messages});
  const {provider, engine, updatedAt} = value;
  return {
    json,
    blocks,
    files,
    // El índice valida `provider` y `engine` cada vez que se lee.
    meta: {
      id: typeof value.id === 'string' && /^[\w-]{1,64}$/.test(value.id) ? value.id : newSessionId(),
      title: titleOf(blocks),
      updatedAt:
        typeof updatedAt === 'number' && updatedAt > 0 ? Math.min(updatedAt, Date.now()) : Date.now(),
      blocks: blocks.length,
      bytes: utf8Length(json),
      model: typeof value.model === 'string' ? value.model : null,
      ...(provider ? {provider: provider as SessionMeta['provider']} : {}),
      ...(engine ? {engine: engine as SessionMeta['engine']} : {}),
      ...(value.leftDevice === true ? {leftDevice: true} : {}),
      ...(value.favorite === true ? {favorite: true} : {}),
    },
  };
}

function isFileRef(value: unknown): value is FileRef {
  return (
    isObject(value) &&
    typeof value.name === 'string' &&
    typeof value.path === 'string' &&
    typeof value.size === 'number' &&
    typeof value.chars === 'number' &&
    (value.kind === 'docx' || value.kind === 'xlsx' || value.kind === 'pdf')
  );
}

function isStats(value: unknown): value is GenerationStats {
  return (
    isObject(value) &&
    ['tokensPerSecond', 'msPerToken', 'promptMs', 'tokensPredicted'].every(k => typeof value[k] === 'number') &&
    ['promptTokens', 'promptPerSecond'].every(k => value[k] === undefined || typeof value[k] === 'number') &&
    typeof value.partial === 'boolean' &&
    typeof value.tokensKnown === 'boolean' &&
    typeof value.stopReason === 'string' &&
    (value.origin === 'local' || value.origin === 'remote')
  );
}

/** Solo los campos que la pantalla conoce, y solo si tienen la forma que espera. */
function readBlock(b: StoredBlock): StoredBlock {
  // Un enlace importado se abre al tocarlo: solo páginas web.
  const sources = (Array.isArray(b.sources) ? b.sources : [])
    .filter(x => isObject(x) && typeof x.title === 'string' && typeof x.url === 'string' && /^https?:\/\//i.test(x.url))
    .map(({title, url}) => ({title, url}));
  const notes = (Array.isArray(b.notes) ? b.notes : []).filter(n => typeof n === 'string');
  const loaded = b.loaded;
  return {
    id: b.id,
    kind: b.kind,
    text: b.text,
    ...(b.kind === 'system' ? {level: b.level} : {}),
    ...(b.partial === true ? {partial: true} : {}),
    ...(b.model === true ? {model: true} : {}),
    ...(isStats(b.stats) ? {stats: b.stats} : {}),
    ...(sources.length > 0 ? {sources} : {}),
    ...(notes.length > 0 ? {notes} : {}),
    ...(typeof b.imagesModel === 'string' ? {imagesModel: b.imagesModel} : {}),
    ...(isObject(loaded) &&
    typeof loaded.model === 'string' &&
    (loaded.engine === 'LiteRT' || loaded.engine === 'llama.cpp') &&
    (loaded.device === 'gpu' || loaded.device === 'cpu')
      ? {loaded: {model: loaded.model, engine: loaded.engine, device: loaded.device}}
      : {}),
  };
}
