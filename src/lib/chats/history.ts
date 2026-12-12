/**
 * chats/history
 *
 * La ventana de mensajes que viaja al modelo. El historial en memoria lleva
 * el system prompt en la posición 0 (ver lib/prompt) y, detrás, los turnos;
 * aquí se decide cuántos caben y qué se recorta.
 */

import type {ChatMessage} from '../chat/types';
import type {ContextLimit} from '../openai/errors';

/**
 * Pares de turnos que viajan a un modelo remoto. Su ventana no depende de la
 * RAM del teléfono, pero el historial entero se paga en cada petición.
 */
export const REMOTE_MAX_INTERACTIONS = 32;

/**
 * Tras una ventana excedida se apunta a esta fracción de lo que el proveedor
 * dice que cabe: se mide en caracteres, sin el tokenizador del modelo, y el
 * margen absorbe el error de esa aproximación.
 */
const FIT_MARGIN = 0.85;
/** Sin cifras del proveedor, se recorta a la mitad. */
const FIT_BLIND = 0.5;

/** Pares de turnos que caben en la ventana deslizante de un modelo local. */
export function getMaxInteractions(isLowMemory: boolean): number {
  return isLowMemory ? 2 : 8;
}

/** Largo de un mensaje, en la única unidad que hay sin tokenizador. */
export function sizeOf(message: ChatMessage): number {
  const calls =
    message.role === 'assistant' && message.tool_calls
      ? JSON.stringify(message.tool_calls).length
      : 0;
  return (message.content ?? '').length + calls;
}

/**
 * Ventana deslizante. Devuelve también cuántos mensajes se quedaron fuera:
 * el modelo perdía en silencio el código que acababa de escribir, y eso hay
 * que poder decirlo en la UI.
 */
export function trimHistory(
  messages: ChatMessage[],
  maxInteractions: number,
): {messages: ChatMessage[]; dropped: number} {
  const systemMsg = messages[0];
  const conversationMsgs = messages.slice(1);
  const maxMessages = maxInteractions * 2;

  if (conversationMsgs.length <= maxMessages) {
    return {messages, dropped: 0};
  }

  const trimmed = conversationMsgs.slice(-maxMessages);
  return {
    messages: [systemMsg, ...trimmed],
    dropped: conversationMsgs.length - trimmed.length,
  };
}

/**
 * Recorta los mensajes más antiguos para que la conversación quepa en la
 * ventana que dice el proveedor. Nunca toca el system prompt ni el último
 * mensaje, que es lo que se está preguntando, y no deja una respuesta
 * huérfana al principio: lo primero que queda es del usuario.
 */
export function shrinkToFit(
  messages: ChatMessage[],
  limit: ContextLimit | undefined,
): {messages: ChatMessage[]; dropped: number} {
  const [system, ...rest] = messages;
  if (rest.length <= 1) {
    return {messages, dropped: 0};
  }
  const ratio =
    limit?.max && limit.requested && limit.requested > limit.max
      ? (limit.max / limit.requested) * FIT_MARGIN
      : FIT_BLIND;
  let current = messages.reduce((n, m) => n + sizeOf(m), 0);
  const target = current * ratio;
  let kept = rest;
  while (kept.length > 1 && current > target) {
    current -= sizeOf(kept[0]);
    kept = kept.slice(1);
  }
  while (kept.length > 1 && kept[0].role !== 'user') {
    kept = kept.slice(1);
  }
  return {messages: [system, ...kept], dropped: rest.length - kept.length};
}
