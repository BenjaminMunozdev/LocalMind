/**
 * models/files
 *
 * Dónde viven los modelos en disco y cómo se copian ahí: un nombre
 * determinista por archivo, una sola copia, y la limpieza de la versión que
 * los dejaba en caché.
 */

import ReactNativeBlobUtil from 'react-native-blob-util';
import {isLiteRtModel, LITERT_EXTENSION} from '../engines/litert';

export const {fs} = ReactNativeBlobUtil;

/** Tamaño del .gguf en bytes, o null si no se pudo leer. */
export async function fileSizeOf(path: string): Promise<number | null> {
  try {
    const size = Number((await fs.stat(path)).size);
    return size > 0 ? size : null;
  } catch {
    return null;
  }
}

/**
 * Los .gguf viven en almacenamiento propio, no en caché: el sistema puede
 * vaciar CacheDir en cualquier momento y la ruta persistida quedaría muerta.
 * Este directorio está excluido del backup y de la transferencia entre
 * dispositivos (ver res/xml/backup_rules.xml y data_extraction_rules.xml).
 */
export const MODELS_DIR = `${fs.dirs.DocumentDir}/models`;
/** Lectores de imágenes (mmproj): aparte, para que no salgan como modelos. */
export const MMPROJ_DIR = `${fs.dirs.DocumentDir}/mmproj`;

/** Un mmproj importado como si fuera un modelo: no se carga solo. */
export function looksLikeMmproj(fileName: string): boolean {
  return /(^|[^a-z])mmproj/i.test(fileName);
}




/** Directorio de la implementación anterior, que sí vivía en caché. */
const LEGACY_MODEL_CACHE_DIR = `${fs.dirs.CacheDir}/llm_models`;

/** FNV-1a de 32 bits. Barato y suficiente para discriminar nombres. */
function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    /* eslint-disable no-bitwise -- FNV-1a se define sobre operaciones de bits */
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
    /* eslint-enable no-bitwise */
  }
  return h.toString(36);
}

/**
 * Nombre determinista en disco, derivado del original más un discriminante.
 *
 * Dos .gguf distintos pueden llamarse igual ("model.gguf" es habitual), así
 * que el nombre a secas se pisaría. El discriminante es el tamaño en base36
 * —gratis, lo da el picker— y cae al hash de la URI de origen cuando el
 * picker no informa del tamaño. No se hashea el contenido: son varios GB.
 *
 * "qwen2.5-3b.gguf" + 4123456789 bytes → "qwen2.5-3b.1uzjq1d.gguf"
 */
export function modelFileName(
  originalName: string,
  sizeBytes: number | null,
  sourceUri: string,
): string {
  const safe = originalName.replace(/[^A-Za-z0-9._-]/g, '_');
  const ext = isLiteRtModel(safe) ? LITERT_EXTENSION : '.gguf';
  const base = safe.toLowerCase().endsWith(ext)
    ? safe.slice(0, -ext.length)
    : safe;
  const discriminator =
    sizeBytes != null && sizeBytes > 0
      ? sizeBytes.toString(36)
      : shortHash(sourceUri);
  return `${base}.${discriminator}${ext}`;
}

/** Deshace modelFileName para mostrar el nombre original al usuario. */
export function displayNameFromFileName(fileName: string): string {
  const match = fileName.match(/^(.*)\.[a-z0-9]+\.(gguf|litertlm)$/i);
  return match ? `${match[1]}.${match[2]}` : fileName;
}

/**
 * Limpieza única al arrancar: la versión anterior copiaba cada .gguf a
 * CacheDir, tanto por su cuenta como vía `copyTo: 'cachesDirectory'` del
 * document picker, que deja el archivo en un subdirectorio aleatorio.
 * Esas copias pueden ocupar varios GB y ya nadie las referencia.
 */
export async function purgeLegacyModelCache(): Promise<void> {
  try {
    if (await fs.exists(LEGACY_MODEL_CACHE_DIR)) {
      const files = await fs.ls(LEGACY_MODEL_CACHE_DIR);
      for (const file of files) {
        await fs.unlink(`${LEGACY_MODEL_CACHE_DIR}/${file}`).catch(() => {});
      }
      await fs.unlink(LEGACY_MODEL_CACHE_DIR).catch(() => {});
    }
  } catch {
    // No existe o no es accesible.
  }

  // Copias sueltas del picker: CacheDir/<uuid>/<algo>.gguf
  try {
    const entries = await fs.ls(fs.dirs.CacheDir);
    for (const entry of entries) {
      const entryPath = `${fs.dirs.CacheDir}/${entry}`;
      if (entry.toLowerCase().endsWith('.gguf')) {
        await fs.unlink(entryPath).catch(() => {});
        continue;
      }
      try {
        const nested = await fs.ls(entryPath);
        for (const file of nested) {
          if (file.toLowerCase().endsWith('.gguf')) {
            await fs.unlink(`${entryPath}/${file}`).catch(() => {});
          }
        }
      } catch {
        // No es un directorio legible.
      }
    }
  } catch {
    // CacheDir inaccesible.
  }
}

/**
 * Copia el .gguf elegido a MODELS_DIR una sola vez, con nombre determinista.
 *
 * El picker se usa SIN `copyTo`, que duplicaba el archivo entero en caché
 * antes de que llegásemos a copiarlo otra vez. Si ya existe una copia del
 * mismo tamaño se reutiliza y no se copia nada.
 */
export async function ensureModelCopy(
  uri: string,
  originalName: string,
  sizeBytes: number | null,
): Promise<string> {
  await fs.mkdir(MODELS_DIR).catch(() => {});
  const dest = `${MODELS_DIR}/${modelFileName(originalName, sizeBytes, uri)}`;

  if (await fs.exists(dest)) {
    if (sizeBytes != null) {
      try {
        const stat = await fs.stat(dest);
        if (Number(stat.size) === sizeBytes) {
          return dest; // Ya instalado e íntegro.
        }
      } catch {
        // Sin stat fiable: se rehace la copia.
      }
    }
    await fs.unlink(dest).catch(() => {});
  }

  await fs.cp(uri, dest);
  return dest;
}
