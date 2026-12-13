/**
 * Lectura de la cabecera de un .gguf.
 *
 * El selector muestra ventana de contexto y cuantización por modelo. Ninguno
 * de los dos es estado de la app: son metadatos del archivo, y llama.rn los
 * lee sin cargar el modelo en memoria.
 */

import {loadLlamaModelInfo} from 'llama.rn';

export interface GgufInfo {
  /** Ventana de contexto máxima que declara el modelo. */
  contextLength?: number;
  /** Cuantización legible: Q4_K_M, Q5_K_S, F16… */
  quantization?: string;
  /** Arquitectura: llama, qwen2, phi3… */
  architecture?: string;
}

/**
 * Tabla `llama_ftype`, transcrita de cpp/llama.h del propio llama.rn.
 * Los huecos son valores retirados o reservados: un archivo con uno de ellos
 * se queda sin etiqueta en vez de recibir una equivocada.
 */
const FTYPE: Record<number, string> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'Q2_K_S',
  22: 'IQ3_XS',
  23: 'IQ3_XXS',
  24: 'IQ1_S',
  25: 'IQ4_NL',
  26: 'IQ3_S',
  27: 'IQ3_M',
  28: 'IQ2_S',
  29: 'IQ2_M',
  30: 'IQ4_XS',
  31: 'IQ1_M',
  32: 'BF16',
  36: 'TQ1_0',
  37: 'TQ2_0',
  38: 'MXFP4_MOE',
  39: 'NVFP4',
  40: 'Q1_0',
  41: 'Q2_0',
};

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Lee los metadatos que necesita el selector. Nunca lanza: un .gguf ilegible
 * o truncado deja la fila con lo que sí se sabe del archivo.
 */
export async function readGgufInfo(path: string): Promise<GgufInfo> {
  let raw: Record<string, unknown>;
  try {
    raw = (await loadLlamaModelInfo(path)) as Record<string, unknown>;
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object') {
    return {};
  }

  const architecture =
    typeof raw['general.architecture'] === 'string'
      ? (raw['general.architecture'] as string)
      : undefined;

  // La clave de contexto lleva el prefijo de la arquitectura: llama, qwen2…
  let contextLength = architecture
    ? asNumber(raw[`${architecture}.context_length`])
    : undefined;
  if (contextLength === undefined) {
    const key = Object.keys(raw).find(k => k.endsWith('.context_length'));
    contextLength = key ? asNumber(raw[key]) : undefined;
  }

  const ftype = asNumber(raw['general.file_type']);
  const quantization = ftype !== undefined ? FTYPE[ftype] : undefined;

  return {architecture, contextLength, quantization};
}
