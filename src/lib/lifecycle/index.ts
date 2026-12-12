/**
 * lifecycle
 *
 * La vida del modelo fuera del turno: qué hacer al abrir la app (boot), al
 * salir y volver de segundo plano (background), el servicio que sostiene el
 * proceso (keepAlive) y por qué murió el proceso anterior (exitReason).
 */

export * from './background';
export * from './boot';
export * from './exitReason';
export * from './keepAlive';
