/**
 * lifecycle/background
 *
 * Qué hacer al salir y al volver de segundo plano.
 *
 * Con `keepAlive` el servicio sostiene el proceso y no hay nada que hacer.
 * Sin él se hace lo mismo que PocketPal: al salir se detiene la generación y
 * se suelta el contexto, y al volver se recarga. Perder el modelo a
 * propósito es mejor que perderlo por sorpresa a media respuesta.
 */

export type BackgroundAction = 'reload' | 'release' | 'none';

export function backgroundAction(
  active: boolean,
  state: {
    /** Hay un modelo soltado al salir que espera volver. */
    pendingReload: boolean;
    keepAlive: boolean;
    /** Hay un motor local en memoria (un remoto no retiene nada). */
    localLoaded: boolean;
  },
): BackgroundAction {
  if (active) {
    return state.pendingReload ? 'reload' : 'none';
  }
  if (state.keepAlive || !state.localLoaded) {
    return 'none';
  }
  return 'release';
}
