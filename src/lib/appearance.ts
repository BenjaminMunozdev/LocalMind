/**
 * Archivos de la decoración y el fondo de la conversación.
 *
 * Se copian a DocumentDir/appearance, aparte de las imágenes adjuntas
 * (lib/images): aquellas se barren al arrancar si ninguna conversación las
 * usa, y estas no pertenecen a ninguna conversación.
 */

import {pick} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';

const fs = ReactNativeBlobUtil.fs;
export const APPEARANCE_DIR = `${fs.dirs.DocumentDir}/appearance`;

export type AppearanceKind = 'decor' | 'wallpaper';

/**
 * La decoración se pide en PNG o WebP, los formatos con transparencia; el
 * fondo puede ser cualquier imagen.
 */
const PICK_TYPES: Record<AppearanceKind, string[]> = {
  decor: ['image/png', 'image/webp'],
  wallpaper: ['image/*'],
};

/** Nombre de la copia: el tipo, la hora y la extensión del original. */
export function appearanceFileName(
  kind: AppearanceKind,
  originalName: string | null,
  now: number,
): string {
  const ext = /\.(jpe?g|png|webp|gif|bmp|heic)$/i.exec(originalName ?? '')?.[1];
  const fallback = kind === 'decor' ? 'png' : 'jpg';
  return `${kind}-${now}.${(ext ?? fallback).toLowerCase()}`;
}

/** Abre el selector y devuelve la ruta de la copia, o null si se canceló. */
export async function pickAppearanceImage(kind: AppearanceKind): Promise<string | null> {
  let result;
  try {
    [result] = await pick({type: PICK_TYPES[kind]});
  } catch {
    return null;
  }
  if (!result?.uri) {
    return null;
  }
  await fs.mkdir(APPEARANCE_DIR).catch(() => {});
  const dest = `${APPEARANCE_DIR}/${appearanceFileName(kind, result.name, Date.now())}`;
  await fs.cp(result.uri, dest);
  return dest;
}

/** Solo se borran copias propias. */
function own(path: string): boolean {
  return path.startsWith(`${APPEARANCE_DIR}/`) && !path.includes('/../');
}

/** Borra una copia que ya no se usa. Nunca lanza. */
export async function deleteAppearanceImage(path: string): Promise<void> {
  if (own(path)) {
    await fs.unlink(path).catch(() => {});
  }
}

/**
 * Borra las copias que ya no están elegidas (una elección interrumpida, o
 * un cambio cuyo borrado falló). Se llama al arrancar. Nunca lanza.
 */
export async function sweepAppearance(inUse: ReadonlySet<string>): Promise<void> {
  try {
    const names = await fs.ls(APPEARANCE_DIR);
    await Promise.all(
      names
        .map(name => `${APPEARANCE_DIR}/${name}`)
        .filter(path => !inUse.has(path))
        .map(deleteAppearanceImage),
    );
  } catch {
    // Sin carpeta: nada que barrer.
  }
}
