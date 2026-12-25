/**
 * Armar lo que viaja al motor.
 *
 * El system prompt no se guarda con cada chat: va en la posición 0 del
 * historial en memoria y se toma de los ajustes. Así, editarlo no toca las
 * conversaciones guardadas y vale desde la siguiente generación.
 */

import type {ChatMessage, ChatRequest} from '../chat/types';
import {fillPromptVars} from './vars';

/** El mensaje de sistema, con el hueco {fecha} todavía sin rellenar. */
export function systemMessage(prompt: string): ChatMessage {
  return {role: 'system', content: prompt};
}

/** Historial nuevo para una conversación: el prompt y sus mensajes. */
export function seedHistory(prompt: string, messages: ChatMessage[]): ChatMessage[] {
  return [systemMessage(prompt), ...messages];
}

/** Sustituye en sitio el prompt de un historial ya sembrado. */
export function replaceSystemPrompt(history: ChatMessage[] | null, prompt: string): void {
  const head = history?.[0];
  if (head?.role === 'system') {
    head.content = prompt;
  }
}

/** El mensaje como viaja: sin la marca de turno, que es de la app. */
function forEngine(message: ChatMessage): ChatMessage {
  if (!('turn' in message)) {
    return message;
  }
  const copy = {...message};
  delete copy.turn;
  return copy;
}

/**
 * La petición al motor. Los huecos del prompt ({fecha}) y la memoria van solo en
 * lo que viaja: el historial guarda el texto con el hueco. La marca de turno
 * no viaja: un proveedor estricto rechazaría el campo.
 */
export function buildRequest(
  history: ChatMessage[],
  options: {temperature: number; enableThinking: boolean; memory?: string | null},
  now: Date = new Date(),
): ChatRequest {
  // La memoria va al final del prompt y, como {fecha}, solo en lo que viaja.
  const tail = options.memory ? `\n\n${options.memory}` : '';
  return {
    messages: history.map((m, i) =>
      i === 0 && m.role === 'system' && typeof m.content === 'string'
        ? {...m, content: fillPromptVars(m.content, now) + tail}
        : forEngine(m),
    ),
    temperature: options.temperature,
    enableThinking: options.enableThinking,
  };
}
