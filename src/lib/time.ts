/**
 * Tiempo relativo para las filas del historial.
 *
 * Sin Intl ni librería: Hermes trae un Intl recortado y distinto en cada
 * plataforma, y aquí solo hacen falta seis casos que además así se pueden
 * probar sin depender del entorno.
 */

import {tr} from './i18n';

/** «12 ago». Los meses van en un solo texto, separados por comas. */
function dayMonth(date: Date): string {
  const mes = tr('tiempo.meses').split(',')[date.getMonth()];
  return tr('tiempo.dia_mes', {dia: date.getDate(), mes});
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** «ahora», «hace 4 min», «hace 3 h», «ayer», «hace 5 días», «12 ago». */
export function relativeTime(at: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - at);

  if (diff < MINUTE) {
    return tr('tiempo.ahora');
  }
  if (diff < HOUR) {
    return tr('tiempo.hace_min', {n: Math.floor(diff / MINUTE)});
  }
  if (diff < DAY) {
    return tr('tiempo.hace_h', {n: Math.floor(diff / HOUR)});
  }

  const days = Math.floor(diff / DAY);
  if (days === 1) {
    return tr('tiempo.ayer');
  }
  if (days < 7) {
    return tr('tiempo.hace_dias', {n: days});
  }

  const date = new Date(at);
  return dayMonth(date);
}

/* ─── Grupos del historial ─── */

export type HistoryGroup = 'hoy' | 'semana' | 'antes';

/** Medianoche local del día de `at`. */
function startOfDay(at: number): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * HOY, ESTA SEMANA (los seis días anteriores) o ANTES, según la última
 * actividad. Por días del calendario local, no por horas: lo de anoche a las
 * 23:50 ya no es de hoy.
 */
export function historyGroup(at: number, now: number = Date.now()): HistoryGroup {
  const today = startOfDay(now);
  if (at >= today) {
    return 'hoy';
  }
  // Seis medianoches atrás, contadas en el calendario (no 6 × 24 h, que se
  // descuadra con el cambio de hora).
  const weekStart = new Date(today);
  weekStart.setDate(weekStart.getDate() - 6);
  return at >= weekStart.getTime() ? 'semana' : 'antes';
}

/** «ahora» (menos de una hora), «15:30» (hoy), «lun» (esta semana), «14 dic». */
export function historyWhen(at: number, now: number = Date.now()): string {
  const group = historyGroup(at, now);
  const date = new Date(at);
  if (group === 'hoy') {
    if (now - at < HOUR) {
      return tr('tiempo.ahora');
    }
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${date.getHours()}:${minutes}`;
  }
  if (group === 'semana') {
    return tr('tiempo.dias').split(',')[date.getDay()];
  }
  return dayMonth(date);
}
