/**
 * Qué cierres cuentan como «Android la cerró por memoria mientras trabajaba».
 *
 * @format
 */

import {isMemoryDeath, memoryDeathText} from '../src/lib/lifecycle/exitReason';

const exit = (reason: number, status: number, importance: number) => ({
  reason,
  status,
  importance,
  timestamp: 0,
});

describe('isMemoryDeath', () => {
  it('el lmkd con la app trabajando (servicio o en pantalla) cuenta', () => {
    expect(isMemoryDeath(exit(3, 0, 125))).toBe(true);
    expect(isMemoryDeath(exit(3, 0, 100))).toBe(true);
    expect(isMemoryDeath(exit(3, 0, 230))).toBe(true);
  });

  it('un SIGKILL a secas con la app trabajando cuenta (el kernel, sin lmkd)', () => {
    expect(isMemoryDeath(exit(2, 9, 125))).toBe(true);
  });

  it('en caché, Android la cierra a menudo: no cuenta', () => {
    expect(isMemoryDeath(exit(3, 0, 400))).toBe(false);
    expect(isMemoryDeath(exit(2, 9, 400))).toBe(false);
  });

  it('otros motivos o señales no cuentan', () => {
    expect(isMemoryDeath(exit(16, 0, 100))).toBe(false); // actualización
    expect(isMemoryDeath(exit(10, 0, 100))).toBe(false); // el usuario
    expect(isMemoryDeath(exit(2, 6, 125))).toBe(false); // SIGABRT: un fallo
    expect(isMemoryDeath(exit(4, 0, 100))).toBe(false); // crash de Java
  });

  it('sin registro, no cuenta', () => {
    expect(isMemoryDeath(null)).toBe(false);
    expect(isMemoryDeath(exit(3, 0, 0))).toBe(false);
  });
});

describe('memoryDeathText', () => {
  it('nombra el modelo y pide cerrar apps desde recientes', () => {
    const text = memoryDeathText('gemma-4-E4B-it.litertlm');
    expect(text).toContain('gemma-4-E4B-it.litertlm');
    expect(text).toContain('recientes');
    expect(text).toContain('LocalMind no puede cerrarlas');
  });
});
