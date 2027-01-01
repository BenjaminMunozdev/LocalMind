/**
 * engines/prepared
 *
 * Las instrucciones ya leídas por un .gguf, guardadas en disco. El primer
 * chat tras cargar el modelo las leía enteras: con un MoE de 11,5 GB eran
 * 25 s, y recuperadas del archivo, 3 (medido el 2026-12-31 con 256 tokens).
 *
 * Hay un solo archivo: pesa unos 60 MB. Va en la caché, que no entra en las
 * copias de seguridad, porque lleva la memoria del usuario; si el sistema la
 * vacía, se vuelve a leer.
 */

import ReactNativeBlobUtil from 'react-native-blob-util';
import {BuildInfo, type LlamaContext} from 'llama.rn';
import {shortHash} from '../hash';

const {fs} = ReactNativeBlobUtil;
const DIR = `${fs.dirs.CacheDir}/prepared`;

/** Borra lo guardado: cambió la memoria o se borró un modelo. Nunca lanza. */
export async function forgetPrepared(): Promise<void> {
  await fs.unlink(DIR).catch(() => {});
}

/**
 * Deja leído `prefix` en el contexto: lo recupera del archivo si es el mismo
 * modelo y el mismo texto, y si no lo lee y lo guarda. Que el archivo sirva
 * lo confirma llama.rn, que compara token a token con cada mensaje.
 */
export async function prepare(context: LlamaContext, modelPath: string, prefix: string): Promise<void> {
  const started = Date.now();
  const path = `${DIR}/${shortHash(`${BuildInfo?.number}\n${modelPath}\n${prefix}`)}.bin`;
  const log = (how: string, tokens: number) =>
    console.info(`[preparado] ${how} · ${tokens} tok · ${((Date.now() - started) / 1000).toFixed(1)} s`);

  if (await fs.exists(path)) {
    try {
      const {tokens_loaded} = await context.loadSession(path);
      if (tokens_loaded > 0) {
        log('recuperado', tokens_loaded);
        return;
      }
    } catch (err: any) {
      console.warn(`[preparado] no se pudo recuperar: ${err?.message ?? err}`);
    }
  }

  const result = await context.completion({prompt: prefix, n_predict: 0});
  if (result.interrupted) {
    return;
  }
  await forgetPrepared();
  await fs.mkdir(DIR);
  // Con otro nombre hasta que está completo: un cierre a medias no deja un
  // archivo cortado con el nombre bueno.
  const partial = `${path}.tmp`;
  await context.saveSession(partial, {tokenSize: result.tokens_evaluated});
  await fs.mv(partial, path);
  log('leído y guardado', result.tokens_evaluated);
}
