/**
 * Armar lo que viaja al motor.
 *
 * El system prompt no se guarda con cada chat: va en la posición 0 del
 * historial en memoria y se toma de los ajustes. Así, editarlo no toca las
 * conversaciones guardadas y vale desde la siguiente generación.
 */

import type {ChatMessage, ChatRequest, FileRef} from '../chat/types';
import {forModel} from '../i18n';
import {promptInUse} from './defaults';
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
 * El mensaje como viaja: sin la marca de turno, que es de la app, y con el
 * texto de sus documentos delante.
 */
function forEngine(message: ChatMessage, fileText?: (path: string) => string | undefined): ChatMessage {
  const files = message.role === 'user' ? message.files : undefined;
  if (!('turn' in message) && !files) {
    return message;
  }
  const copy = {...message} as ChatMessage & {turn?: string};
  delete copy.turn;
  if (copy.role === 'user' && files) {
    delete copy.files;
    copy.content = withFiles(files, copy.content, fileText);
  }
  return copy;
}

/** El texto de los documentos, cada uno marcado, y después el mensaje. */
export function withFiles(
  files: FileRef[],
  content: string,
  fileText?: (path: string) => string | undefined,
): string {
  const parts = files.map(f => {
    const text = fileText?.(f.path);
    return text === undefined
      ? forModel(
          `[archivo adjunto: ${f.name} · no se pudo leer; dile al usuario que lo vuelva a adjuntar]`,
          `[attached file: ${f.name} · it could not be read; tell the user to attach it again]`,
        )
      : forModel(
          `[archivo adjunto: ${f.name}${f.summary ? ' · resumen por partes' : f.truncated ? ' · solo el comienzo' : ''}]\n`,
          `[attached file: ${f.name}${f.summary ? ' · summary by parts' : f.truncated ? ' · only the beginning' : ''}]\n`,
        ) +
          `${text.slice(0, f.chars)}\n[${forModel('fin de', 'end of')} ${f.name}]`;
  });
  return `${parts.join('\n\n')}\n\n${content}`;
}

/**
 * La petición al motor. Los huecos del prompt ({fecha}) y la memoria van solo en
 * lo que viaja: el historial guarda el texto con el hueco. La marca de turno
 * no viaja: un proveedor estricto rechazaría el campo.
 */
export function buildRequest(
  history: ChatMessage[],
  options: {
    temperature: number;
    enableThinking: boolean;
    memory?: string | null;
    /** El texto de un documento adjunto, por su ruta. */
    fileText?: (path: string) => string | undefined;
  },
  now: Date = new Date(),
): ChatRequest {
  // La memoria va al final del prompt y, como {fecha}, solo en lo que viaja.
  const tail = options.memory ? `\n\n${options.memory}` : '';
  return {
    messages: history.map((m, i) =>
      i === 0 && m.role === 'system' && typeof m.content === 'string'
        ? {...m, content: fillPromptVars(promptInUse(m.content), now) + tail}
        : forEngine(m, options.fileText),
    ),
    temperature: options.temperature,
    enableThinking: options.enableThinking,
  };
}
