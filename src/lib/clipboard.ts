/**
 * Portapapeles.
 *
 * Envuelve @react-native-clipboard/clipboard para que ninguna pantalla
 * dependa del módulo nativo directamente y para que copiar no pueda tumbar un
 * render: si el módulo no responde, se pierde la copia y nada más.
 */

import Clipboard from '@react-native-clipboard/clipboard';

/** Copia al portapapeles. Devuelve si se pudo. Nunca lanza. */
export function copyText(text: string): boolean {
  if (!text) {
    return false;
  }
  try {
    Clipboard.setString(text);
    return true;
  } catch {
    return false;
  }
}
