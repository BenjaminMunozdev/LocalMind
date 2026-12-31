/**
 * models/footprint
 *
 * Cuánto de un .gguf ocupa memoria de verdad una vez cargado.
 *
 * Con mmap, lo que cuenta es lo que se toca. Las capas se recorren enteras en
 * cada token, pero una tabla de embeddings solo se lee en las filas de los
 * tokens que aparecen. En los modelos «E» de Gemma 4 la tabla por capa
 * (`per_layer_token_embd`) es un 30-40 % del archivo: medido en Gemma 4 E4B
 * Q3_K_M (1,59 de 4,06 GB) y Nemotron Bolt E4B Q3_K_XL (1,21 de 4,22 GB).
 * Contarla entera hacía avisar que no cabían, y cargarlos con la ventana
 * mínima, cuando el pico real era de 2,1 y 3,3 GB.
 *
 * La tabla de palabras (`token_embd`) solo se lee por filas si el modelo trae
 * una salida aparte; si no, la salida es esa misma tabla y se lee entera.
 *
 * En un MoE, cada token usa solo unos pocos expertos de cada capa: van aparte
 * para que loadPlan decida qué contar si el modelo entero no cabe.
 */

import {NativeModules} from 'react-native';
import type {ExpertBytes} from '../engines/loadPlan';

export interface GgufTensorBytes {
  perLayerEmbd: number;
  tokenEmbd: number;
  /** 0 si el modelo no trae salida propia. */
  output: number;
  /** Expertos enrutados (`_exps`); 0 si no es MoE. */
  experts: number;
  /** De esos, los que usa un token. */
  expertsPerToken: number;
}

export interface ModelFootprint {
  /** Lo que ocupará, con todos los expertos incluidos. */
  bytes: number;
  /** null si no es MoE. */
  experts: ExpertBytes | null;
}

interface GgufNative {
  tensorBytes(path: string): Promise<GgufTensorBytes>;
}

const native: GgufNative | null =
  (NativeModules.LocalMindGguf as GgufNative | undefined) ?? null;

/** Bytes del archivo que se leen por filas y no cuentan como ocupados. */
export function rowReadBytes(
  t: Pick<GgufTensorBytes, 'perLayerEmbd' | 'tokenEmbd' | 'output'>,
): number {
  return t.perLayerEmbd + (t.output > 0 ? t.tokenEmbd : 0);
}

/** Por ruta y tamaño: un archivo reemplazado con otro tamaño se vuelve a leer. */
const cache = new Map<string, ModelFootprint>();

/**
 * Lo que ocupará en memoria un .gguf de `fileBytes`. Leer la cabecera cuesta
 * una fracción de segundo y se recuerda. Nunca lanza: si no se puede leer,
 * cuenta el archivo entero, que es el lado prudente.
 */
export async function modelFootprint(
  path: string,
  fileBytes: number,
): Promise<ModelFootprint> {
  if (!native || !path.toLowerCase().endsWith('.gguf')) {
    return {bytes: fileBytes, experts: null};
  }
  const key = `${path}:${fileBytes}`;
  const known = cache.get(key);
  if (known) {
    return known;
  }
  let skipped = 0;
  let experts: ExpertBytes | null = null;
  try {
    const t = await native.tensorBytes(path);
    // Nunca más de lo que pesa el archivo, por si la cabecera miente.
    skipped = Math.max(0, Math.min(rowReadBytes(t), fileBytes));
    if (t.experts > 0 && t.experts <= fileBytes - skipped) {
      experts = {total: t.experts, perToken: t.expertsPerToken};
    }
  } catch {
    // Sin cabecera, el archivo entero.
  }
  const name = path.split('/').pop();
  if (skipped > 0) {
    console.info(
      `[memoria] ${name}: ${gb(skipped)} de embeddings se leen por filas y no cuentan como ocupados`,
    );
  }
  if (experts) {
    console.info(
      `[memoria] ${name}: MoE, ${gb(experts.total)} de expertos, ${gb(experts.perToken)} por token`,
    );
  }
  const footprint = {bytes: fileBytes - skipped, experts};
  cache.set(key, footprint);
  return footprint;
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;
