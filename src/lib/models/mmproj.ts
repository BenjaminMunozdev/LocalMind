/**
 * models/mmproj
 *
 * El lector de imágenes (mmproj) de cada .gguf: elegirlo, comprobar que lo
 * es, guardarlo aparte de los modelos y borrarlo cuando nadie lo usa. Un
 * mismo mmproj sirve para varias cuantizaciones del mismo modelo.
 */

import {Platform} from 'react-native';
import {pick} from '@react-native-documents/picker';
import {readGgufInfo} from '../ggufInfo';
import {loadMmprojMap, saveMmproj} from '../storage';
import {fileSizeOf, fs, MMPROJ_DIR, modelFileName} from './files';

/** Ruta del mmproj de un modelo, si tiene uno y sigue en disco. */
export async function mmprojPathFor(modelPath: string): Promise<string | null> {
  const modelFile = modelPath.split('/').pop() ?? modelPath;
  const mmproj = loadMmprojMap()[modelFile];
  if (!mmproj) {
    return null;
  }
  const path = `${MMPROJ_DIR}/${mmproj}`;
  return (await fs.exists(path)) ? path : null;
}

/** Borra el mmproj si ningún modelo lo usa ya. */
export async function deleteMmprojIfUnused(mmprojFile: string): Promise<void> {
  if (Object.values(loadMmprojMap()).includes(mmprojFile)) {
    return;
  }
  await fs.unlink(`${MMPROJ_DIR}/${mmprojFile}`).catch(() => {});
}

/**
 * Elige un mmproj para este modelo, lo copia (o reusa la copia) y lo
 * asocia. Devuelve su ruta, o null si se canceló. Lanza si el archivo no es
 * un mmproj.
 */
export async function pickMmprojFor(modelFile: string): Promise<string | null> {
  let result;
  try {
    [result] = await pick({
      type: Platform.OS === 'android' ? ['*/*'] : ['public.data'],
    });
  } catch {
    return null; // Cancelado.
  }
  if (!result?.uri) {
    return null;
  }
  const name = result.name || 'mmproj.gguf';
  if (!name.toLowerCase().endsWith('.gguf')) {
    throw new Error('el lector de imágenes es un archivo .gguf (mmproj)');
  }
  await fs.mkdir(MMPROJ_DIR).catch(() => {});
  const mmprojFile = modelFileName(name, result.size ?? null, result.uri);
  const dest = `${MMPROJ_DIR}/${mmprojFile}`;
  // El mismo archivo elegido para otro modelo ya está: se comparte.
  if ((await fileSizeOf(dest)) !== (result.size ?? -1)) {
    await fs.cp(result.uri, dest);
  }
  // Un mmproj se declara con la arquitectura «clip».
  const info = await readGgufInfo(dest);
  if (info.architecture !== 'clip') {
    await deleteMmprojIfUnused(mmprojFile);
    throw new Error(
      'ese archivo no es un lector de imágenes. busca uno que empiece por ' +
        '«mmproj» en la página del modelo',
    );
  }
  const previous = loadMmprojMap()[modelFile];
  saveMmproj(modelFile, mmprojFile);
  if (previous && previous !== mmprojFile) {
    await deleteMmprojIfUnused(previous);
  }
  return dest;
}

/**
 * Suelta el mmproj del modelo y devuelve cuál era. El archivo se borra
 * aparte (deleteMmprojIfUnused), después de soltarlo del motor.
 */
export function forgetMmprojOf(modelFile: string): string | null {
  const mmproj = loadMmprojMap()[modelFile] ?? null;
  saveMmproj(modelFile, null);
  return mmproj;
}
