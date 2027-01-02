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
 *
 * Con `inBlocks` salen de a media ventana. Un modelo local relee toda la
 * conversación cuando cambia su comienzo: de a uno, pasaba en cada mensaje.
 */
export function trimHistory(
  messages: ChatMessage[],
  maxInteractions: number,
  inBlocks = false,
): {messages: ChatMessage[]; dropped: number} {
  const systemMsg = messages[0];
  const conversationMsgs = messages.slice(1);
  const maxMessages = maxInteractions * 2;

  if (conversationMsgs.length <= maxMessages) {
    return {messages, dropped: 0};
  }

  const excess = conversationMsgs.length - maxMessages;
  // Media ventana en mensajes: tantos como intercambios caben.
  const dropped = inBlocks ? Math.ceil(excess / maxInteractions) * maxInteractions : excess;
  return {messages: [systemMsg, ...conversationMsgs.slice(dropped)], dropped};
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

/* ─── Editar y regenerar ─── */

/** Un turno del usuario en la pantalla: el id de su bloque y lo que escribió. */
export interface TurnRef {
  id: string;
  text: string;
}

/** Lo que el turno apuntó como pregunta: el texto, o el texto con resultados detrás. */
function asksFor(message: ChatMessage, text: string): boolean {
  return (
    message.role === 'user' &&
    message.turn === undefined &&
    (message.content === text || message.content.startsWith(`${text}\n\n`))
  );
}

/**
 * Dónde empieza un turno en `messages`, buscando antes de `before`: su primer
 * mensaje marcado con su id o, en mensajes sin marcas (conversaciones
 * guardadas por versiones anteriores), el último que pregunta su texto.
 * -1 si no está.
 */
function startOf(messages: ChatMessage[], turn: TurnRef, before: number, head: number): number {
  const tagged = messages.findIndex(m => m.role !== 'system' && m.turn === turn.id);
  if (tagged !== -1 && tagged < before) {
    return tagged;
  }
  for (let i = before - 1; i >= head; i--) {
    if (asksFor(messages[i], turn.text)) {
      return i;
    }
  }
  return -1;
}

/**
 * El historial sin el primer turno de `turns` ni nada de lo que vino
 * después. `turns` va en orden, del turno que se edita (o regenera) al
 * último de la conversación; `previous` es el turno de justo antes, si hay.
 *
 * Si el turno editado no aparece puede ser por dos cosas. O salió de la
 * ventana por el principio, y entonces tampoco queda nada anterior a él: vuelve
 * solo el system prompt. O nunca entró, porque falló antes de apuntarse, y
 * entonces el turno anterior sigue ahí y lo que hay hasta el corte es suyo.
 */
export function rewindHistory(
  messages: ChatMessage[],
  turns: TurnRef[],
  previous?: TurnRef,
): ChatMessage[] {
  const head = messages[0]?.role === 'system' ? 1 : 0;
  let cut = messages.length;
  for (let k = turns.length - 1; k >= 1; k--) {
    const at = startOf(messages, turns[k], cut, head);
    if (at !== -1) {
      cut = at;
    }
  }
  const target = turns[0] ? startOf(messages, turns[0], cut, head) : -1;
  if (target !== -1) {
    cut = target;
  } else if (!previous || startOf(messages, previous, cut, head) === -1) {
    cut = head;
  }
  return messages.slice(0, cut);
}
