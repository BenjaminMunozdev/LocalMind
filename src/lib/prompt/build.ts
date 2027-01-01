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
 * El prompt con sus huecos y la memoria. La memoria va al final, pero antes
 * del último párrafo si es el de la fecha: así todo lo anterior es igual de
 * un día a otro. `fixed` es cuánto mide esa parte; sin ella, undefined.
 */
function systemContent(
  prompt: string,
  memory: string | null | undefined,
  now: Date,
): {content: string; fixed?: number} {
  const tail = memory ? `\n\n${memory}` : '';
  const cut = prompt.lastIndexOf('\n\n');
  const head = prompt.slice(0, Math.max(cut, 0));
  const last = prompt.slice(cut);
  if (cut < 0 || !last.includes('{fecha}') || head.includes('{fecha}')) {
    return {content: fillPromptVars(prompt, now) + tail};
  }
  const fixed = `${head}${tail}\n\n`;
  return {content: fixed + fillPromptVars(last.slice(2), now), fixed: fixed.length};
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
  const head = history[0];
  const system =
    head?.role === 'system' ? systemContent(promptInUse(head.content), options.memory, now) : null;
  return {
    messages: history.map((m, i) =>
      i === 0 && system ? ({...m, content: system.content} as ChatMessage) : forEngine(m, options.fileText),
    ),
    ...(system?.fixed ? {fixedSystem: system.fixed} : {}),
    temperature: options.temperature,
    enableThinking: options.enableThinking,
  };
}
