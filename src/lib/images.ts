/**
 * Imágenes adjuntas a un mensaje.
 *
 * Se copian a DocumentDir/images: el picker entrega un content:// que puede
 * dejar de valer, y la conversación guardada tiene que poder mostrarlas y
 * volver a mandarlas al modelo.
 */

import {pick, types} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';

const fs = ReactNativeBlobUtil.fs;
export const IMAGES_DIR = `${fs.dirs.DocumentDir}/images`;

/** Nombre del archivo copiado: único y con la extensión del original. */
export function imageFileName(originalName: string | null, now: number): string {
  const ext = /\.(jpe?g|png|webp|gif|bmp|heic)$/i.exec(originalName ?? '')?.[1];
  return `${now}.${(ext ?? 'jpg').toLowerCase()}`;
}

/** Abre el selector de imágenes y devuelve la ruta de la copia, o null. */
export async function pickImage(): Promise<string | null> {
  let result;
  try {
    [result] = await pick({type: [types.images]});
  } catch {
    // Cancelado.
    return null;
  }
  if (!result?.uri) {
    return null;
  }
  await fs.mkdir(IMAGES_DIR).catch(() => {});
  const dest = `${IMAGES_DIR}/${imageFileName(result.name, Date.now())}`;
  await fs.cp(result.uri, dest);
  return dest;
}

/** Para <Image>: una ruta local necesita el esquema file://. */
export function imageUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

/** Solo se borran copias propias: nunca un archivo fuera de IMAGES_DIR. */
function ownImage(path: string): boolean {
  return path.startsWith(`${IMAGES_DIR}/`) && !path.includes('/../');
}

/** Borra las copias de estas imágenes. Nunca lanza. */
export async function deleteImages(paths: readonly string[]): Promise<void> {
  await Promise.all(
    paths.filter(ownImage).map(path => fs.unlink(path).catch(() => {})),
  );
}

/**
 * Borra las copias que ya no usa ninguna conversación: las de conversaciones
 * que el tope del historial descartó, o las de bloques recortados. Se llama
 * al arrancar, cuando no puede haber una imagen elegida a medio enviar.
 * Devuelve cuántas borró. Nunca lanza.
 */
export async function sweepImages(inUse: ReadonlySet<string>): Promise<number> {
  try {
    const names = await fs.ls(IMAGES_DIR);
    const orphans = names
      .map(name => `${IMAGES_DIR}/${name}`)
      .filter(path => !inUse.has(path));
    await deleteImages(orphans);
    return orphans.length;
  } catch {
    // Sin carpeta de imágenes: nada que limpiar.
    return 0;
  }
}
