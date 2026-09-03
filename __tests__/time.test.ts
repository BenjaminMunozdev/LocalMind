/**
 * @format
 */

import {relativeTime} from '../src/lib/time';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('tiempo relativo', () => {
  const now = new Date('2026-03-14T12:00:00Z').getTime();

  it('agrupa por minutos, horas y días', () => {
    expect(relativeTime(now - 5_000, now)).toBe('ahora');
    expect(relativeTime(now - 4 * MIN, now)).toBe('hace 4 min');
    expect(relativeTime(now - 3 * HOUR, now)).toBe('hace 3 h');
    expect(relativeTime(now - DAY, now)).toBe('ayer');
    expect(relativeTime(now - 5 * DAY, now)).toBe('hace 5 días');
  });

  it('pasada la semana da la fecha, sin depender de Intl', () => {
    const enero = new Date(2026, 0, 12, 10).getTime();
    expect(relativeTime(enero, new Date(2026, 1, 1).getTime())).toBe('12 ene');
  });

  it('un futuro por desajuste de reloj no dice «hace -1»', () => {
    expect(relativeTime(now + HOUR, now)).toBe('ahora');
  });
});
