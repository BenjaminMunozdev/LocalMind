/**
 * attachments
 *
 * Documentos adjuntos a un mensaje: .docx y .xlsx. El módulo nativo
 * LocalMindDocuments saca su texto en markdown, y el texto se guarda en
 * DocumentDir/attachments. La conversación lleva solo la referencia
 * (`FileRef`): una conversación guardada tiene un tope de 256 KB, y un
 * documento puede pasarlo solo. El texto se lee de disco al armar cada
 * petición.
 */

import {NativeModules} from 'react-native';
import {pick, types} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import type {FileRef} from './chat/types';

const fs = ReactNativeBlobUtil.fs;
export const ATTACHMENTS_DIR = `${fs.dirs.DocumentDir}/attachments`;

/** Más que esto no cabe en ninguna ventana razonable, ni local ni remota. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;

interface DocumentsNative {
  extractText(uri: string, kind: FileRef['kind'], maxChars: number): Promise<{text: string; truncated: boolean}>;
}

const native = (NativeModules.LocalMindDocuments as DocumentsNative | undefined) ?? null;

/** El texto ya leído, por ruta: cada petición lo vuelve a necesitar. */
const cache = new Map<string, string>();

export function kindOf(name: string | null): FileRef['kind'] | null {
  const ext = /\.(docx|xlsx)$/i.exec(name ?? '')?.[1];
  return ext ? (ext.toLowerCase() as FileRef['kind']) : null;
}

/** «84 KB», «2,3 MB». */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/**
 * Abre el selector, saca el texto y lo guarda. Null si se canceló; lanza
 * con un mensaje para el usuario si el archivo no sirve.
 */
export async function pickDocument(): Promise<FileRef | null> {
  let result;
  try {
    [result] = await pick({type: [types.docx, types.xlsx]});
  } catch {
    return null;
  }
  if (!result?.uri) {
    return null;
  }
  const name = result.name ?? 'documento';
  const kind = kindOf(name);
  if (!kind) {
    throw new Error(`${name}: solo se leen .docx y .xlsx por ahora`);
  }
  const size = result.size ?? 0;
  if (size > MAX_FILE_BYTES) {
    throw new Error(`${name} pesa ${sizeLabel(size)}: el tope es ${sizeLabel(MAX_FILE_BYTES)}`);
  }
  if (!native) {
    throw new Error('esta versión de la app no lee documentos');
  }
  const {text, truncated} = await native.extractText(result.uri, kind, MAX_TEXT_CHARS);
  if (!text.trim()) {
    throw new Error(`${name} no trae texto`);
  }
  await fs.mkdir(ATTACHMENTS_DIR).catch(() => {});
  const path = `${ATTACHMENTS_DIR}/${Date.now()}.txt`;
  await fs.writeFile(path, text, 'utf8');
  cache.set(path, text);
  console.info(
    `[adjunto] ${name} · ${sizeLabel(size)} · ${text.length} car.${truncated ? ' · recortado' : ''} · ${kind}`,
  );
  return {name, path, size, kind, chars: text.length, ...(truncated ? {truncated} : {})};
}

/**
 * El texto de estos adjuntos, por ruta. Uno que ya no está en disco queda
 * fuera, y la petición dice que no se pudo leer. Nunca lanza.
 */
export async function fileTexts(paths: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await Promise.all(
    [...new Set(paths)].map(async path => {
      let text = cache.get(path);
      if (text === undefined && ownFile(path)) {
        text = await fs.readFile(path, 'utf8').catch(() => undefined);
        if (text !== undefined) {
          cache.set(path, text);
        }
      }
      if (text !== undefined) {
        out.set(path, text);
      }
    }),
  );
  return out;
}

/** Solo se borran archivos propios: nunca uno fuera de ATTACHMENTS_DIR. */
function ownFile(path: string): boolean {
  return path.startsWith(`${ATTACHMENTS_DIR}/`) && !path.includes('/../');
}

export async function deleteAttachments(paths: readonly string[]): Promise<void> {
  await Promise.all(
    paths.filter(ownFile).map(path => {
      cache.delete(path);
      return fs.unlink(path).catch(() => {});
    }),
  );
}

/** Como sweepImages: borra los textos que ya no usa ninguna conversación. */
export async function sweepAttachments(inUse: ReadonlySet<string>): Promise<number> {
  try {
    const orphans = (await fs.ls(ATTACHMENTS_DIR))
      .map(name => `${ATTACHMENTS_DIR}/${name}`)
      .filter(path => !inUse.has(path));
    await deleteAttachments(orphans);
    return orphans.length;
  } catch {
    return 0;
  }
}
