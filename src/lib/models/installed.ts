/**
 * models/installed
 *
 * Los modelos instalados: listarlos con lo que se sabe de cada uno sin
 * cargarlo, y borrar sus archivos.
 */

import {isLiteRtModel} from '../engines/litert';
import {forgetPreparedModel} from '../engines/prepared';
import {readGgufInfo} from '../ggufInfo';
import {forgetGpuFailed, loadMmprojMap, saveMmproj} from '../storage';
import {displayNameFromFileName, fileSizeOf, fs, MMPROJ_DIR, MODELS_DIR} from './files';
import {deleteMmprojIfUnused} from './mmproj';

export interface InstalledModel {
  /** Nombre original, para mostrar. */
  name: string;
  /** Nombre real en disco, con discriminante. Es lo que espera deleteModel. */
  fileName: string;
  path: string;
  sizeBytes: number;
  /** Si este modelo es el que está mapeado ahora mismo en memoria. */
  isLoaded: boolean;
  /** Quién lo ejecuta: llama.rn (.gguf) o LiteRT-LM (.litertlm). */
  runtime: 'llama' | 'litert';
  /** Ventana de contexto que declara el .gguf, si se pudo leer. */
  contextLength?: number;
  /** Cuantización del .gguf, si se pudo leer. */
  quantization?: string;
  /** Lector de imágenes (mmproj) asociado a este .gguf. */
  mmproj?: {fileName: string; name: string; sizeBytes: number};
}

/** Los modelos en disco. `currentPath` es el cargado ahora, si hay. */
export async function listInstalledModels(
  currentPath: string | null,
): Promise<InstalledModel[]> {
  try {
    if (!(await fs.exists(MODELS_DIR))) {
      return [];
    }
    const files = await fs.ls(MODELS_DIR);
    const models: InstalledModel[] = [];
    const mmprojs = loadMmprojMap();
    for (const fileName of files) {
      const litert = isLiteRtModel(fileName);
      if (!fileName.toLowerCase().endsWith('.gguf') && !litert) {
        continue;
      }
      const path = `${MODELS_DIR}/${fileName}`;
      let sizeBytes = 0;
      try {
        sizeBytes = Number((await fs.stat(path)).size) || 0;
      } catch {
        // Sin tamaño fiable.
      }
      // Metadatos del archivo, no estado de la app: se leen de la cabecera
      // del .gguf sin cargarlo en memoria. Un .litertlm no tiene esa
      // cabecera, y su ventana la decide la carga.
      const info = litert ? {} : await readGgufInfo(path);
      const mmprojFile = litert ? undefined : mmprojs[fileName];
      const mmprojPath = mmprojFile ? `${MMPROJ_DIR}/${mmprojFile}` : null;
      const mmprojBytes = mmprojPath ? await fileSizeOf(mmprojPath) : null;

      models.push({
        name: displayNameFromFileName(fileName),
        fileName,
        path,
        sizeBytes,
        // Estado vivo, leído en el momento de la llamada.
        isLoaded: currentPath === path,
        runtime: litert ? 'litert' : 'llama',
        contextLength: 'contextLength' in info ? info.contextLength : undefined,
        quantization: 'quantization' in info ? info.quantization : undefined,
        // Si el archivo desapareció, no hay lector que mostrar.
        ...(mmprojFile && mmprojBytes != null
          ? {
              mmproj: {
                fileName: mmprojFile,
                name: displayNameFromFileName(mmprojFile),
                sizeBytes: mmprojBytes,
              },
            }
          : {}),
      });
    }
    return models;
  } catch {
    return [];
  }
}

/** Ruta de un modelo instalado por su nombre de archivo en disco. */
export function installedPath(fileName: string): string {
  return `${MODELS_DIR}/${fileName}`;
}

/**
 * Borra el archivo del modelo, lo que se recordaba de su GPU y su lector de
 * imágenes si ningún otro lo usa. Soltarlo de memoria es cosa de quien llama.
 */
export async function deleteModelFiles(fileName: string): Promise<void> {
  const path = installedPath(fileName);
  try {
    await fs.unlink(path);
  } catch {
    // Ya no estaba.
  }
  forgetGpuFailed(path);
  await forgetPreparedModel(path);
  const mmproj = loadMmprojMap()[fileName];
  if (mmproj) {
    saveMmproj(fileName, null);
    await deleteMmprojIfUnused(mmproj);
  }
}
