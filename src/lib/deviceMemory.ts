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

import {NativeModules} from 'react-native';

interface MemoryNative {
  read(): Promise<{
    availBytes: number;
    totalBytes: number;
    thresholdBytes: number;
    lowMemory: boolean;
  }>;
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
    const info = await native.read();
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
  } catch {
    return null;
  }
}
