/**
 * share
 *
 * Texto que llega del menú «Compartir» de otra app, por el módulo nativo
 * LocalMindShare: el del arranque (la app estaba cerrada) y los que llegan
 * con la app abierta. Viene de afuera: va al cuadro de texto como si el
 * usuario lo hubiera escrito, nunca se envía solo.
 */

import {DeviceEventEmitter, NativeModules} from 'react-native';

interface ShareNative {
  getInitialShare(): Promise<string | null>;
}

const native = (NativeModules.LocalMindShare as ShareNative | undefined) ?? null;
const EVENT = 'LocalMindShare';

/** Una página entera compartida no debe colgar el cuadro ni llenar la ventana. */
export const MAX_SHARE_CHARS = 8000;
export const CLIPPED_MARK = '\n[…recortado]';

export function clipShared(text: string): string {
  return text.length > MAX_SHARE_CHARS ? text.slice(0, MAX_SHARE_CHARS) + CLIPPED_MARK : text;
}

/** Llama a `onText` con cada texto compartido. Devuelve cómo dejar de escuchar. */
export function subscribeShare(onText: (text: string) => void): () => void {
  let alive = true;
  const deliver = (text: unknown) => {
    if (alive && typeof text === 'string' && text.trim()) {
      onText(clipShared(text));
    }
  };
  native?.getInitialShare().then(deliver, () => {});
  const sub = DeviceEventEmitter.addListener(EVENT, deliver);
  return () => {
    alive = false;
    sub.remove();
  };
}
