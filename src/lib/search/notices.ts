/**
 * search/notices
 *
 * Los avisos de búsqueda que la app escribe en la respuesta. Los dice la
 * app y no el modelo: el modelo puede callar que la búsqueda falló o
 * contestar de memoria como si fuera de hoy.
 */

import {searchFailure} from './service';

export const SEARCH_FEEDBACK = '\n> [Buscando información web...]\n';

/**
 * La búsqueda es lo único del turno que ocurre fuera del contexto nativo, y
 * dura lo que dure la red. Si el modelo se libera o se borra mientras tanto,
 * no hay a quién pedirle la continuación: el turno se cierra diciéndolo.
 */
/** El modelo pidió otra búsqueda y no escribió nada más. */
export const SEARCH_AGAIN_FEEDBACK =
  '\n> [El modelo pidió otra búsqueda: se hace una por turno.]\n';

/** Con un documento en la conversación, la búsqueda que pide el modelo no se hace. */
export const DOC_NO_SEARCH_FEEDBACK =
  '\n> [No busqué en internet: con un documento en la conversación respondo con él. ' +
  'Para buscar, quítalo o abre una conversación nueva.]\n';

/** Lo que recibe el modelo en lugar de los resultados. */
export const DOC_NO_SEARCH_MESSAGE =
  'No se hizo la búsqueda: responde solo con el documento adjunto. ' +
  'Si la respuesta no está en él, dilo.';

/** Los resultados no cupieron en la ventana junto con la conversación. */
export const WINDOW_FULL_FEEDBACK =
  '\n> [Los resultados de la búsqueda no cupieron en la ventana del modelo: no hay respuesta. ' +
  'Prueba en una conversación nueva o con un modelo de más ventana.]\n';

export const RELEASED_FEEDBACK =
  '\n> [Modelo liberado durante la búsqueda. La respuesta queda a medias.]\n';

/** Mientras la app lee el enlace que mandó el usuario. */
export function linkFeedback(host: string): string {
  return `\n> [Leyendo ${host}...]\n`;
}

export const LINK_FAILED_FEEDBACK = '\n> [No pude leer la página. La respuesta no trae su contenido.]\n';

export const FAILED_FEEDBACK_LEAD = '\n> [La búsqueda falló: ';

/**
 * Lo que ve el usuario si la búsqueda falló, dicho por la app y no por el
 * modelo, que puede callarlo o contestar de memoria como si fuera de hoy.
 */
export function failedFeedback(searchResult: string): string {
  const reason = searchFailure(searchResult);
  return reason
    ? `${FAILED_FEEDBACK_LEAD}${reason}. La respuesta no trae datos de internet.]\n`
    : '';
}

/**
 * Los avisos los escribe la app, no el modelo: no son tokens. Tras el de la
 * búsqueda el modelo aún tiene que leer los resultados, y contar desde el
 * aviso mezclaba la búsqueda y la lectura en la velocidad de escritura (con
 * Gemma E4B, 4,5 tok/s en pantalla para 11,8 reales).
 */
export function isSearchNotice(token: string): boolean {
  return (
    token === SEARCH_FEEDBACK ||
    token === SEARCH_AGAIN_FEEDBACK ||
    token === RELEASED_FEEDBACK ||
    token === WINDOW_FULL_FEEDBACK ||
    token === DOC_NO_SEARCH_FEEDBACK ||
    token.startsWith(FAILED_FEEDBACK_LEAD)
  );
}
