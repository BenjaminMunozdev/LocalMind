/**
 * search/notices
 *
 * Los avisos de búsqueda que la app escribe en la respuesta. Los dice la
 * app y no el modelo: el modelo puede callar que la búsqueda falló o
 * contestar de memoria como si fuera de hoy.
 */

import {forModel, replyLanguage, tr} from '../i18n';
import {appNotice} from '../segments';
import {searchFailure} from './service';

export const searchFeedback = () => appNotice(tr('busqueda.buscando'));

/**
 * La búsqueda es lo único del turno que ocurre fuera del contexto nativo, y
 * dura lo que dure la red. Si el modelo se libera o se borra mientras tanto,
 * no hay a quién pedirle la continuación: el turno se cierra diciéndolo.
 */
/** El modelo pidió otra búsqueda y no escribió nada más. */
export const searchAgainFeedback = () => appNotice(tr('busqueda.otra_busqueda'));

/** Con un documento en la conversación, la búsqueda que pide el modelo no se hace. */
export const docNoSearchFeedback = () => appNotice(tr('busqueda.no_con_documento'));

/** Lo que recibe el modelo en lugar de los resultados. */
export const docNoSearchMessage = () =>
  forModel(
    'No se hizo la búsqueda: responde solo con el documento adjunto. ' +
      'Si la respuesta no está en él, dilo.',
    'The search was not done: answer only with the attached document. ' +
      `If the answer is not in it, say so. ${replyLanguage()}`,
  );

/** Los resultados no cupieron en la ventana junto con la conversación. */
export const windowFullFeedback = () => appNotice(tr('busqueda.no_cupo'));

export const releasedFeedback = () => appNotice(tr('busqueda.modelo_liberado'));

/** Mientras la app lee el enlace que mandó el usuario. */
export function linkFeedback(host: string): string {
  return appNotice(tr('busqueda.leyendo_enlace', {host}));
}

export const linkFailedFeedback = () => appNotice(tr('busqueda.enlace_fallo'));

/** Cómo empieza el aviso de una búsqueda fallida, hasta el motivo. */
const failedLead = () => appNotice(tr('busqueda.fallo')).split('{motivo}')[0];

/**
 * Lo que ve el usuario si la búsqueda falló, dicho por la app y no por el
 * modelo, que puede callarlo o contestar de memoria como si fuera de hoy.
 */
export function failedFeedback(searchResult: string): string {
  const reason = searchFailure(searchResult);
  return reason ? appNotice(tr('busqueda.fallo', {motivo: reason})) : '';
}

/**
 * Los avisos los escribe la app, no el modelo: no son tokens. Tras el de la
 * búsqueda el modelo aún tiene que leer los resultados, y contar desde el
 * aviso mezclaba la búsqueda y la lectura en la velocidad de escritura (con
 * Gemma E4B, 4,5 tok/s en pantalla para 11,8 reales).
 */
export function isSearchNotice(token: string): boolean {
  return (
    token === searchFeedback() ||
    token === searchAgainFeedback() ||
    token === releasedFeedback() ||
    token === windowFullFeedback() ||
    token === docNoSearchFeedback() ||
    token.startsWith(failedLead())
  );
}
