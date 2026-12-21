/**
 * exitReason
 *
 * Por qué murió el proceso anterior, según Android (ApplicationExitInfo,
 * desde Android 11). Antes de morir no hay cifra que avise: Android cerró la
 * app con 540, 703 y 978 MB "disponibles". Pero después sí queda escrito el
 * motivo, y con eso el arranque decide no volver a cargar a ciegas un modelo
 * que acaba de ahogar al teléfono.
 *
 * Como el resto de `lib`, nada de aquí lanza.
 */

import {NativeModules} from 'react-native';

export interface LastExit {
  /** ApplicationExitInfo.REASON_*. */
  reason: number;
  /** Con REASON_SIGNALED, la señal. */
  status: number;
  /** RunningAppProcessInfo.IMPORTANCE_* del proceso al morir. */
  importance: number;
  timestamp: number;
}

/** ApplicationExitInfo.REASON_SIGNALED. */
const REASON_SIGNALED = 2;
/** ApplicationExitInfo.REASON_LOW_MEMORY: lo mató el lmkd. */
const REASON_LOW_MEMORY = 3;
/** SIGKILL. */
const SIGKILL = 9;
/**
 * RunningAppProcessInfo.IMPORTANCE_PERCEPTIBLE. Hasta aquí la app estaba
 * trabajando: en pantalla o con el servicio de «mantener activo». Más allá
 * (en caché, 400) Android la cierra a menudo sin que pase nada raro, y
 * al volver se recarga como siempre.
 */
const IMPORTANCE_PERCEPTIBLE = 230;

interface ExitNative {
  lastExit?(): Promise<Partial<LastExit> | null>;
}

const native: ExitNative | null =
  (NativeModules.LocalMindMemory as ExitNative | undefined) ?? null;

/** El cierre más reciente de la app, o null si no hay registro. */
export async function readLastExit(): Promise<LastExit | null> {
  if (!native?.lastExit) {
    return null;
  }
  try {
    const raw = await native.lastExit();
    if (!raw || typeof raw.reason !== 'number') {
      return null;
    }
    return {
      reason: raw.reason,
      status: Number(raw.status) || 0,
      importance: Number(raw.importance) || 0,
      timestamp: Number(raw.timestamp) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Android cerró la app por falta de memoria mientras trabajaba. Cuenta el
 * lmkd (LOW_MEMORY) y también un SIGKILL a secas: con el teléfono ahogado, el
 * kernel a veces mata sin pasar por el lmkd (el 2026-12-09 pasó con la app en
 * importancia 125).
 */
export function isMemoryDeath(exit: LastExit | null): boolean {
  if (!exit || exit.importance <= 0 || exit.importance > IMPORTANCE_PERCEPTIBLE) {
    return false;
  }
  return (
    exit.reason === REASON_LOW_MEMORY ||
    (exit.reason === REASON_SIGNALED && exit.status === SIGKILL)
  );
}

/**
 * Android cerró la app por memoria, trabajando o en segundo plano. Al
 * volver no se empieza de cero: sigue la conversación de antes. Un SIGKILL
 * suelto en segundo plano no cuenta: también puede ser la limpieza de MIUI.
 */
export function killedForMemory(exit: LastExit | null): boolean {
  return isMemoryDeath(exit) || exit?.reason === REASON_LOW_MEMORY;
}

/** El aviso del arranque: qué pasó y qué hacer antes de recargar. */
export function memoryDeathText(modelName: string): string {
  return (
    `android cerró LocalMind por falta de memoria mientras ${modelName} ` +
    'trabajaba. para que no vuelva a pasar, cierra las apps que no uses ' +
    'desde recientes antes de recargarlo (LocalMind no puede cerrarlas), o ' +
    'elige un modelo más chico.'
  );
}
