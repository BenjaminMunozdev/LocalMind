/**
 * search/turn
 *
 * Lo que el turno necesita decidir sobre la búsqueda: si buscar antes de
 * preguntar, cuánto texto de página leer según la velocidad del motor y
 * dónde van los resultados en el historial.
 */

import type {ChatEngine, ChatMessage} from '../chat/types';
import {needsFreshData} from './freshness';
import {
  LINK_CHARS_FAST,
  LINK_CHARS_SLOW,
  PAGE_CHARS_FAST,
  PAGE_CHARS_SLOW,
  SNIPPET_CHARS_FAST,
  SNIPPET_CHARS_SLOW,
} from './service';

/**
 * Buscar antes de preguntar, sin esperar a que el modelo lo pida: para
 * "¿a cuánto está el dólar hoy?" los modelos chicos a veces contestan de
 * memoria. Solo en local, que es donde están los modelos que no obedecen; un
 * remoto sigue el prompt. Con una imagen la pregunta es sobre ella.
 */
export function shouldSearchFirst(
  text: string,
  options: {local: boolean; builtInSearch: boolean; hasImages: boolean},
): boolean {
  return (
    options.local && options.builtInSearch && !options.hasImages && needsFreshData(text)
  );
}

/**
 * El trozo de página que acompaña a los resultados se lee entero antes de
 * responder: en un .gguf en CPU cada 100 tokens son unos 7 s, en GPU o en
 * remoto casi nada.
 */
export function searchOptionsFor(engine: ChatEngine): {
  pageChars: number;
  snippetChars: number;
  linkChars: number;
} {
  const fastReader =
    engine.kind === 'remote' ||
    ('runtime' in engine &&
      engine.runtime === 'litert' &&
      'gpu' in engine &&
      engine.gpu === true);
  return fastReader
    ? {pageChars: PAGE_CHARS_FAST, snippetChars: SNIPPET_CHARS_FAST, linkChars: LINK_CHARS_FAST}
    : {pageChars: PAGE_CHARS_SLOW, snippetChars: SNIPPET_CHARS_SLOW, linkChars: LINK_CHARS_SLOW};
}

/**
 * El primer enlace http(s) del mensaje, sin el punto o paréntesis que lo
 * cierra en la frase; null si no trae. Ningún modelo abre enlaces: si el
 * usuario manda uno, la app lee la página antes de preguntar.
 */
export function linkIn(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"'«»]+/i);
  return match ? match[0].replace(/[.,;:!?)\]}»]+$/, '') : null;
}

/** El dominio del enlace, para el aviso. */
export function linkHost(url: string): string {
  return url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].replace(/^www\./, '');
}

/**
 * Los resultados de una búsqueda hecha antes de preguntar van en el mismo
 * mensaje que la pregunta, y no en otro de usuario seguido, que LiteRT
 * tomaría como una conversación nueva. Si la pregunta ya no es el último
 * mensaje, devuelve null y quien llama los agrega aparte.
 */
export function withResultsInQuestion(
  history: ChatMessage[],
  question: string,
  results: string,
): ChatMessage[] | null {
  const last = history[history.length - 1];
  if (last?.role !== 'user' || last.content !== question) {
    return null;
  }
  // Es el mismo mensaje con los resultados detrás: conserva sus imágenes y
  // su turno.
  return [...history.slice(0, -1), {...last, content: `${question}\n\n${results}`}];
}
