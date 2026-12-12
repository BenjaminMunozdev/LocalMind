/**
 * turn/stats
 *
 * Las métricas de una respuesta, tal como las ve la pantalla.
 */

import type {ChatResult, StopReason} from '../chat/types';

/** Métricas de la última completion. Nunca son medias de sesión. */
export interface GenerationStats {
  /** Tokens por segundo de generación. */
  tokensPerSecond: number;
  /** Milisegundos por token generado. */
  msPerToken: number;
  /** Latencia del prefill; lo más cercano a time-to-first-token. */
  promptMs: number;
  tokensPredicted: number;
  /** Tokens del prompt leídos en este turno (sin la caché), si se saben. */
  promptTokens?: number;
  /** Velocidad de esa lectura, si se sabe. */
  promptPerSecond?: number;
  /** La generación se cortó antes de terminar: el dato está incompleto. */
  partial: boolean;
  /**
   * Por qué paró. Con n_predict sin tope, 'contextFull' es el límite real y
   * el único que el usuario necesita ver anunciado.
   */
  stopReason: StopReason;
  /**
   * Quién generó. En remoto los tiempos se miden en el cliente, red
   * incluida, y los tokens los cuenta el proveedor.
   */
  origin: 'local' | 'remote';
  /**
   * Si tokensPerSecond y tokensPredicted son cifras de verdad. Un proveedor
   * que no informa de tokens lo deja en false, y la UI se calla antes que
   * inventarlas.
   */
  tokensKnown: boolean;
}

// El motivo del corte es del contrato común: lo reporta cualquier motor.
export type {StopReason};

/**
 * Traduce el resultado de un motor a las métricas que ve la UI. `partial`
 * viene de si la generación se cortó, y 'stopped' de si fue el usuario quien
 * la cortó: el motor sabe que lo interrumpieron, pero no quién.
 */
export function toStats(
  result: ChatResult,
  origin: 'local' | 'remote',
  partial: boolean,
  stoppedByUser = false,
): GenerationStats {
  return {
    ...result.timing,
    partial,
    stopReason: stoppedByUser ? 'stopped' : result.stopReason,
    origin,
    tokensKnown: origin === 'local' || result.usage !== undefined,
  };
}
