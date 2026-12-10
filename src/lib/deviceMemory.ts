/**
 * deviceMemory
 *
 * Cuánta memoria puede dar el sistema ahora mismo. La RAM total no sirve para
 * decidir si un modelo cabe: en un teléfono de 8 GB con el sistema y otras
 * apps ocupando, lo libre puede ser 1 GB o 4 GB según el momento.
 *
 * Como el resto de `lib`, nada de aquí lanza: sin el módulo nativo (otra
 * plataforma, un binario viejo) se devuelve null y quien llama decide con
 * prudencia.
 */

import {DeviceEventEmitter, NativeModules} from 'react-native';

interface MemoryNative {
  read(): Promise<{
    availBytes: number;
    totalBytes: number;
    thresholdBytes: number;
    lowMemory: boolean;
  }>;
  startTicks?(intervalMs: number): void;
  stopTicks?(): void;
}

const native: MemoryNative | null =
  (NativeModules.LocalMindMemory as MemoryNative | undefined) ?? null;

/** MemAvailable del sistema en bytes, o null si no se puede leer. */
export async function readAvailableMemory(): Promise<number | null> {
  if (!native) {
    return null;
  }
  try {
    const info = await native.read();
    const avail = Number(info?.availBytes);
    return Number.isFinite(avail) && avail > 0 ? avail : null;
  } catch {
    return null;
  }
}

export interface MemoryInfo {
  /** MemAvailable: lo que el sistema puede dar sin matar a nadie. */
  availBytes: number;
  /** RAM total que ve el kernel. */
  totalBytes: number;
  /** Desde dónde el sistema empieza a matar apps en caché. */
  thresholdBytes: number;
  /** availBytes <= thresholdBytes, según el sistema. */
  lowMemory: boolean;
}

/** Las cuatro cifras de ActivityManager.MemoryInfo, o null. */
export async function readMemoryInfo(): Promise<MemoryInfo | null> {
  if (!native) {
    return null;
  }
  try {
    return toMemoryInfo(await native.read());
  } catch {
    return null;
  }
}

function toMemoryInfo(info: any): MemoryInfo | null {
  const avail = Number(info?.availBytes);
  if (!Number.isFinite(avail) || avail <= 0) {
    return null;
  }
  const total = Number(info?.totalBytes);
  const threshold = Number(info?.thresholdBytes);
  return {
    availBytes: avail,
    totalBytes: Number.isFinite(total) && total > 0 ? total : 0,
    thresholdBytes: Number.isFinite(threshold) && threshold > 0 ? threshold : 0,
    lowMemory: info?.lowMemory === true,
  };
}

/** El evento con que el módulo nativo manda cada lectura. */
export const MEMORY_TICK_EVENT = 'LocalMindMemoryTick';

/**
 * Llama a `onReading` cada `intervalMs` con la memoria del sistema, hasta que
 * se llame a lo que devuelve. El reloj es nativo: los setInterval de JS se
 * pausan con la app en segundo plano, y es ahí donde se usa.
 */
export function watchMemory(
  intervalMs: number,
  onReading: (info: MemoryInfo) => void,
): () => void {
  if (!native?.startTicks) {
    return () => {};
  }
  const sub = DeviceEventEmitter.addListener(MEMORY_TICK_EVENT, raw => {
    const info = toMemoryInfo(raw);
    if (info) {
      onReading(info);
    }
  });
  try {
    native.startTicks(intervalMs);
  } catch {
    sub.remove();
    return () => {};
  }
  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    sub.remove();
    try {
      native.stopTicks?.();
    } catch {
      // El módulo ya no está: el reloj se fue con él.
    }
  };
}
