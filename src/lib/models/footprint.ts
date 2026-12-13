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
 */

import {NativeModules} from 'react-native';

export interface GgufTensorBytes {
  perLayerEmbd: number;
  tokenEmbd: number;
  /** 0 si el modelo no trae salida propia. */
  output: number;
}

interface GgufNative {
  tensorBytes(path: string): Promise<GgufTensorBytes>;
}

const native: GgufNative | null =
  (NativeModules.LocalMindGguf as GgufNative | undefined) ?? null;

/** Bytes del archivo que se leen por filas y no cuentan como ocupados. */
export function rowReadBytes(t: GgufTensorBytes): number {
  return t.perLayerEmbd + (t.output > 0 ? t.tokenEmbd : 0);
}

/** Por ruta y tamaño: un archivo reemplazado con otro tamaño se vuelve a leer. */
const cache = new Map<string, number>();

/**
 * Lo que ocupará en memoria un .gguf de `fileBytes`. Leer la cabecera cuesta
 * una fracción de segundo y se recuerda. Nunca lanza: si no se puede leer,
 * cuenta el archivo entero, que es el lado prudente.
 */
export async function residentModelBytes(
  path: string,
  fileBytes: number,
): Promise<number> {
  if (!native || !path.toLowerCase().endsWith('.gguf')) {
    return fileBytes;
  }
  const key = `${path}:${fileBytes}`;
  let skipped = cache.get(key);
  if (skipped === undefined) {
    try {
      skipped = rowReadBytes(await native.tensorBytes(path));
    } catch {
      skipped = 0;
    }
    // Nunca más de lo que pesa el archivo, por si la cabecera miente.
    skipped = Math.max(0, Math.min(skipped, fileBytes));
    cache.set(key, skipped);
    if (skipped > 0) {
      console.info(
        `[memoria] ${path.split('/').pop()}: ${(skipped / 1024 ** 3).toFixed(2)} GB ` +
          'de embeddings se leen por filas y no cuentan como ocupados',
      );
    }
  }
  return fileBytes - skipped;
}
