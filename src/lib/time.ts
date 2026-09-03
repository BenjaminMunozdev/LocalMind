/**
 * Tiempo relativo para las filas del historial.
 *
 * Sin Intl ni librería: Hermes trae un Intl recortado y distinto en cada
 * plataforma, y aquí solo hacen falta seis casos que además así se pueden
 * probar sin depender del entorno.
 */

const MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** «ahora», «hace 4 min», «hace 3 h», «ayer», «hace 5 días», «12 ago». */
export function relativeTime(at: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - at);

  if (diff < MINUTE) {
    return 'ahora';
  }
  if (diff < HOUR) {
    return `hace ${Math.floor(diff / MINUTE)} min`;
  }
  if (diff < DAY) {
    return `hace ${Math.floor(diff / HOUR)} h`;
  }

  const days = Math.floor(diff / DAY);
  if (days === 1) {
    return 'ayer';
  }
  if (days < 7) {
    return `hace ${days} días`;
  }

  const date = new Date(at);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
