/**
 * memoryWatch
 *
 * Cuándo soltar el modelo por falta de memoria mientras genera en segundo
 * plano. Desde Android 14 el sistema ya no avisa con onTrimMemory
 * (RUNNING_CRITICAL y compañía no se envían desde la API 34), así que se
 * mira la memoria a mano.
 *
 * Con el servicio en primer plano la app es "perceptible" (oom_adj 200): el
 * lmkd mata antes todo lo que está en caché, los servicios y la app anterior.
 * Medido en el POCO F6 (dumpsys activity oom): las apps en caché caen con
 * menos de 221 MB libres, que es el `threshold` de ActivityManager, y las
 * perceptibles con menos de 110 MB. Cortar en el doble del threshold deja
 * margen para terminar el turno, guardarlo y soltar el modelo antes de que
 * el lmkd llegue a nosotros.
 */

import type {MemoryInfo} from './deviceMemory';

/** Cada cuánto se mira. Soltar el modelo tarda menos de un segundo. */
export const WATCH_INTERVAL_MS = 3000;

/** Lecturas bajas seguidas para cortar: un pico pasajero no basta. */
export const STRIKES_TO_STOP = 2;

const MiB = 1024 * 1024;

/** Piso por si el sistema da un threshold raro o ninguno. */
const MIN_FLOOR = 384 * MiB;

/** Por debajo de esto, la lectura cuenta como baja. */
export function lowFloorBytes(thresholdBytes: number): number {
  return Math.max(2 * thresholdBytes, MIN_FLOOR);
}

export function isLowMemory(info: MemoryInfo): boolean {
  return info.lowMemory || info.availBytes < lowFloorBytes(info.thresholdBytes);
}

/** Lecturas bajas seguidas después de esta: se reinicia con una normal. */
export function nextStrikes(strikes: number, low: boolean): number {
  return low ? strikes + 1 : 0;
}

/** Una línea para logcat con la lectura y la decisión. */
export function describeReading(info: MemoryInfo, strikes: number): string {
  const mb = (bytes: number) => `${Math.round(bytes / MiB)} MB`;
  const verdict =
    strikes >= STRIKES_TO_STOP
      ? 'corta'
      : strikes > 0
      ? `baja ${strikes}/${STRIKES_TO_STOP}`
      : 'ok';
  return (
    `[memoria] segundo plano: libre ${mb(info.availBytes)} · umbral ` +
    `${mb(lowFloorBytes(info.thresholdBytes))} · lowMemory ${info.lowMemory} · ${verdict}`
  );
}
