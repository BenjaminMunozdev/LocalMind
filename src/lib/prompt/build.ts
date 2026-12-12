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

/**
 * La petición al motor. Los huecos del prompt ({fecha}) se rellenan solo en
 * lo que viaja: el historial guarda el texto con el hueco.
 */
export function buildRequest(
  history: ChatMessage[],
  options: {temperature: number; enableThinking: boolean},
  now: Date = new Date(),
): ChatRequest {
  return {
    messages: history.map((m, i) =>
      i === 0 && m.role === 'system' && typeof m.content === 'string'
        ? {...m, content: fillPromptVars(m.content, now)}
        : m,
    ),
    temperature: options.temperature,
    enableThinking: options.enableThinking,
  };
}
