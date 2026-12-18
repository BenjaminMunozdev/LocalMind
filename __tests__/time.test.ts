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

describe('grupos del historial', () => {
  const {historyGroup, historyWhen} = require('../src/lib/time');
  // Jueves 17 de diciembre de 2026, 16:00 hora local.
  const now = new Date(2026, 11, 17, 16, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

  it('hoy, esta semana o antes, por días del calendario', () => {
    expect(historyGroup(at(17, 0, 5), now)).toBe('hoy');
    expect(historyGroup(at(16, 23, 50), now)).toBe('semana');
    expect(historyGroup(at(11, 0, 0), now)).toBe('semana');
    expect(historyGroup(at(10, 23, 59), now)).toBe('antes');
  });

  it('«ahora», la hora, el día abreviado o la fecha', () => {
    expect(historyWhen(at(17, 15, 30), now)).toBe('ahora');
    expect(historyWhen(at(17, 9, 5), now)).toBe('9:05');
    expect(historyWhen(at(14, 12), now)).toBe('lun');
    expect(historyWhen(at(16, 23), now)).toBe('mié');
    expect(historyWhen(at(3, 12), now)).toBe('3 dic');
  });
});
