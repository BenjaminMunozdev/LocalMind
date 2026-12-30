/**
 * attachments
 *
 * Documentos adjuntos a un mensaje: .docx, .xlsx y .pdf. El módulo nativo
 * LocalMindDocuments saca su texto en markdown, y el texto se guarda en
 * DocumentDir/attachments. La conversación lleva solo la referencia
 * (`FileRef`): una conversación guardada tiene un tope de 256 KB, y un
 * documento puede pasarlo solo. El texto se lee de disco al armar cada
 * petición.
 */

import {NativeModules} from 'react-native';
import {pick, types} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import type {ChatRequest, ChatResult, FileRef} from './chat/types';
import {decimal, forModel, tr, trNative} from './i18n';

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
  const ext = /\.(docx|xlsx|pdf)$/i.exec(name ?? '')?.[1];
  return ext ? (ext.toLowerCase() as FileRef['kind']) : null;
}

/** «84 KB», «2,3 MB». */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${decimal(bytes / 1024 / 1024)} MB`;
}

/**
 * Abre el selector, saca el texto y lo guarda. Null si se canceló; lanza
 * con un mensaje para el usuario si el archivo no sirve.
 */
export async function pickDocument(): Promise<FileRef | null> {
  let result;
  try {
    [result] = await pick({type: [types.docx, types.xlsx, types.pdf]});
  } catch {
    return null;
  }
  if (!result?.uri) {
    return null;
  }
  const name = result.name ?? tr('comun.documento');
  const kind = kindOf(name);
  if (!kind) {
    throw new Error(tr('adjunto.solo_se_leen_docx_xlsx', {nombre: name}));
  }
  const size = result.size ?? 0;
  if (size > MAX_FILE_BYTES) {
    throw new Error(tr('adjunto.pesa_el_tope_es', {nombre: name, tamano: sizeLabel(size), max: sizeLabel(MAX_FILE_BYTES)}));
  }
  if (!native) {
    throw new Error(tr('adjunto.esta_version_de_la_app'));
  }
  const {text, truncated} = await native
    .extractText(result.uri, kind, MAX_TEXT_CHARS)
    .catch((err: Error) => {
      throw new Error(trNative(err.message, {tipo: kind}));
    });
  if (!text.trim()) {
    // Un PDF escaneado es una imagen por página: sin OCR no hay texto.
    throw new Error(kind === 'pdf' ? tr('adjunto.no_trae_texto_puede_ser', {nombre: name}) : tr('adjunto.no_trae_texto', {nombre: name}));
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

/* ─── ¿Cabe en la ventana? ─── */

/** Sin cuenta del motor: unos cuatro caracteres por token, como en litert. */
export const CHARS_PER_TOKEN = 4;
/**
 * Lo que queda libre para el prompt, la pregunta, una búsqueda que pida el
 * modelo (~900 tokens con los resultados) y la respuesta. Con 1024, en una
 * ventana de 4096 la búsqueda no cabía y la respuesta salía en blanco.
 */
export const RESERVE_TOKENS = 2048;

export function tokensOf(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/**
 * Cuántos tokens le quedan al documento en la ventana, o null si no se sabe
 * (un remoto sin el dato del catálogo): ahí manda el recorte del proveedor.
 */
export function roomFor(window: number, used: number): number | null {
  return window > 0 ? Math.max(0, window - used - RESERVE_TOKENS) : null;
}

/**
 * Null si el documento cabe (o no se sabe la ventana); si no, lo que dice el
 * aviso: cuánto necesita, cuánto queda y en cuántas partes se resumiría.
 */
export function misfit(
  file: FileRef,
  window: number,
  used: number,
): {need: number; room: number; parts: number} | null {
  const room = roomFor(window, used);
  const need = tokensOf(file.chars);
  return room === null || need <= room ? null : {need, room, parts: partsFor(file, room)};
}

/** Solo el comienzo que cabe. */
export function headOnly(file: FileRef, tokens: number): FileRef {
  return {...file, chars: Math.min(file.chars, tokens * CHARS_PER_TOKEN), truncated: true};
}

/** Partes de unos `maxChars`, cortando entre párrafos cuando se puede. */
export function splitParts(text: string, maxChars: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('\n\n', maxChars);
    if (cut < maxChars / 2) {
      cut = rest.lastIndexOf('\n', maxChars);
    }
    if (cut < maxChars / 2) {
      cut = maxChars;
    }
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) {
    parts.push(rest);
  }
  return parts;
}

/** Cuántas partes saldrían, para avisar antes de empezar. */
export function partsFor(file: FileRef, tokens: number): number {
  return Math.max(1, Math.ceil(file.chars / partChars(tokens)));
}

/** Cada parte con su instrucción tiene que caber con holgura. */
function partChars(tokens: number): number {
  return Math.max(1000, Math.floor(tokens * CHARS_PER_TOKEN * 0.7));
}

export class SummaryCancelled extends Error {
  constructor() {
    super(tr('adjunto.resumen_cancelado'));
  }
}

/**
 * Resume el documento por partes con completions aparte, fuera de la
 * conversación, y guarda el resumen como un adjunto nuevo. Si los resúmenes
 * juntos tampoco caben, los vuelve a resumir. Lanza SummaryCancelled si el
 * usuario para.
 */
export async function summarizeInParts(
  file: FileRef,
  tokens: number,
  complete: (request: ChatRequest) => Promise<ChatResult>,
  onProgress: (part: number, total: number) => void,
): Promise<FileRef> {
  let text = (await fileTexts([file.path])).get(file.path);
  if (text === undefined) {
    throw new Error(tr('adjunto.no_se_encontro_el_texto', {nombre: file.name}));
  }
  const started = Date.now();
  let rounds = 0;
  do {
    const parts = splitParts(text, partChars(tokens));
    const summaries: string[] = [];
    for (const [i, part] of parts.entries()) {
      onProgress(i + 1, parts.length);
      const result = await complete({
        messages: [
          {
            role: 'system',
            content: forModel(
              'Resumes partes de un documento. Escribe solo el resumen, en el idioma del documento, ' +
                'con sus datos concretos: nombres, cifras, fechas y conclusiones. No inventes nada.',
              "You summarize parts of a document. Write only the summary, in the document's language, " +
                'with its specific data: names, figures, dates and conclusions. Do not make anything up.',
            ),
          },
          {
            role: 'user',
            content: `${forModel(
              `Parte ${i + 1} de ${parts.length} de «${file.name}». Resúmela en no más de 150 palabras:`,
              `Part ${i + 1} of ${parts.length} of "${file.name}". Summarize it in no more than 150 words:`,
            )}\n\n${part}`,
          },
        ],
        temperature: 0.3,
        enableThinking: false,
      });
      if (result.interrupted) {
        throw new SummaryCancelled();
      }
      summaries.push(`${forModel('Parte', 'Part')} ${i + 1}: ${(result.content ?? '').trim()}`);
    }
    text = summaries.join('\n\n');
    rounds++;
  } while (tokensOf(text.length) > tokens && rounds < 3);

  await fs.mkdir(ATTACHMENTS_DIR).catch(() => {});
  const path = `${ATTACHMENTS_DIR}/${Date.now()}.txt`;
  await fs.writeFile(path, text, 'utf8');
  cache.set(path, text);
  console.info(
    `[adjunto] ${file.name} resumido · ${file.chars} → ${text.length} car. · ${rounds} vuelta(s) · ` +
      `${Math.round((Date.now() - started) / 1000)} s`,
  );
  const short = text.length > tokens * CHARS_PER_TOKEN ? tokens * CHARS_PER_TOKEN : text.length;
  return {...file, path, chars: short, summary: true, ...(short < text.length ? {truncated: true} : {})};
}
