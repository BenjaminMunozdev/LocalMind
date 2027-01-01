/**
 * engines/prepared
 *
 * Las instrucciones ya leídas por un .gguf, guardadas en disco. El primer
 * chat tras cargar el modelo las leía enteras: con un MoE de 11,5 GB eran
 * 25 s, y recuperadas del archivo, 3 (medido el 2026-12-31 con 256 tokens).
 *
 * También la última conversación: al reabrirla tras cargar el modelo se
 * releía entera (45 s con 529 tokens, el 2026-12-31).
 *
 * Hay un archivo de instrucciones por modelo, para alternar sin releerlas, y
 * uno solo de la conversación; pesan de 40 a 80 MB. Van en la caché, que no
 * entra en las copias de seguridad, porque llevan texto del usuario; si el
 * sistema la vacía, se vuelve a leer.
 */

import ReactNativeBlobUtil from 'react-native-blob-util';
import {BuildInfo, type LlamaContext} from 'llama.rn';
import {shortHash} from '../hash';

const {fs} = ReactNativeBlobUtil;
const DIR = `${fs.dirs.CacheDir}/prepared`;
const CHAT_DIR = `${DIR}/chat`;

/** Cuántas veces se pidió borrar: lo que se leía entonces ya no se guarda. */
let forgets = 0;

const dirOf = (modelPath: string) => `${DIR}/${shortHash(modelPath)}`;

/** Borra lo guardado de todos los modelos: cambió la memoria. Nunca lanza. */
export async function forgetPrepared(): Promise<void> {
  forgets++;
  await fs.unlink(DIR).catch(() => {});
}

/** Borra lo guardado de un modelo que se borró. Nunca lanza. */
export async function forgetPreparedModel(modelPath: string): Promise<void> {
  // La conversación puede ser la suya.
  await forgetPreparedChat();
  await fs.unlink(dirOf(modelPath)).catch(() => {});
}

/** Borra la conversación guardada: se borró un chat. Nunca lanza. */
export async function forgetPreparedChat(): Promise<void> {
  forgets++;
  await fs.unlink(CHAT_DIR).catch(() => {});
}

const fileFor = (dir: string, modelPath: string, prefix: string) =>
  `${dir}/${shortHash(`${BuildInfo?.number}\n${modelPath}\n${prefix}`)}.bin`;

function log(how: string, tokens: number | undefined, started: number): void {
  console.info(`[preparado] ${how} · ${tokens} tok · ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

/**
 * Que el archivo sirva lo confirma llama.rn, que compara token a token con
 * cada mensaje.
 */
async function recover(context: LlamaContext, path: string, what: string): Promise<boolean> {
  const started = Date.now();
  if (!(await fs.exists(path))) {
    return false;
  }
  try {
    const {tokens_loaded} = await context.loadSession(path);
    if (tokens_loaded > 0) {
      log(what, tokens_loaded, started);
      return true;
    }
  } catch (err: any) {
    console.warn(`[preparado] no se pudo recuperar: ${err?.message ?? err}`);
  }
  return false;
}

/** Lee `prefix` y lo guarda como el único archivo de `dir`. */
async function readAndSave(
  context: LlamaContext,
  dir: string,
  path: string,
  prefix: string,
  what: string,
): Promise<void> {
  const started = Date.now();
  const before = forgets;
  const result = await context.completion({prompt: prefix, n_predict: 0});
  if (result.interrupted) {
    return;
  }
  log(what, result.timings?.prompt_n, started);
  if (before !== forgets) {
    return;
  }
  await fs.unlink(dir).catch(() => {});
  await fs.mkdir(dir);
  // Con otro nombre hasta que está completo: un cierre a medias no deja un
  // archivo cortado con el nombre bueno.
  const partial = `${path}.tmp`;
  await context.saveSession(partial, {tokenSize: result.tokens_evaluated});
  await fs.mv(partial, path);
  if (before !== forgets) {
    await fs.unlink(dir).catch(() => {});
  }
}

/** Deja leídas las instrucciones: las recupera del archivo, o las lee y guarda. */
export async function prepare(context: LlamaContext, modelPath: string, prefix: string): Promise<void> {
  const dir = dirOf(modelPath);
  const path = fileFor(dir, modelPath, prefix);
  if (!(await recover(context, path, 'recuperado'))) {
    await readAndSave(context, dir, path, prefix, 'leído y guardado');
  }
}

/** Lee la conversación tras una respuesta y la guarda. */
export function prepareChat(context: LlamaContext, modelPath: string, prefix: string): Promise<void> {
  return readAndSave(context, CHAT_DIR, fileFor(CHAT_DIR, modelPath, prefix), prefix, 'conversación');
}

/** Recupera la conversación si es la guardada. No la lee. */
export function recoverChat(context: LlamaContext, modelPath: string, prefix: string): Promise<boolean> {
  return recover(context, fileFor(CHAT_DIR, modelPath, prefix), 'conversación recuperada');
}
