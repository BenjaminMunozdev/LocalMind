/**
 * prompt/vars
 *
 * Huecos que la app rellena en el system prompt justo antes de cada
 * generación. El prompt guardado conserva el hueco: así la fecha es la del
 * día en que se escribe el mensaje, no la del día en que se editó el prompt.
 *
 * Un modelo pequeño no sabe qué día es. Sin la fecha, "hoy" o "lo último" lo
 * resuelve con su fecha de corte, y contesta de memoria cosas que tendría
 * que buscar.
 */

import {forModel} from '../i18n';

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "lunes 8 de diciembre de 2026", en la hora local del teléfono. */
export function fechaLarga(now: Date): string {
  const spanish = `${DIAS[now.getDay()]} ${now.getDate()} de ${MESES[now.getMonth()]} de ${now.getFullYear()}`;
  return forModel(
    spanish,
    `${DAYS[now.getDay()]}, ${MONTHS[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`,
  );
}

/** Rellena `{fecha}`. Sin huecos, devuelve el texto tal cual. */
export function fillPromptVars(prompt: string, now: Date = new Date()): string {
  return prompt.includes('{fecha}')
    ? prompt.split('{fecha}').join(fechaLarga(now))
    : prompt;
}
