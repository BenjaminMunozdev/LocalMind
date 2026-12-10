import {clock, exitLine, formatLine} from '../src/lib/logFile';

const at = new Date(2026, 11, 10, 9, 5, 7);

describe('formatLine', () => {
  it('guarda las líneas con etiqueta, con la hora', () => {
    expect(formatLine('info', ['[memoria] libre 900 MB'], at)).toBe(
      '- 09:05:07 [memoria] libre 900 MB',
    );
  });

  it('guarda todo aviso y error, marcado', () => {
    expect(formatLine('warn', ['algo raro'], at)).toBe('- 09:05:07 AVISO algo raro');
    expect(formatLine('error', [new Error('falló')], at)).toBe(
      '- 09:05:07 ERROR Error: falló',
    );
  });

  it('ignora el resto de console.log', () => {
    expect(formatLine('log', ['Running "LocalMind"'], at)).toBeNull();
  });

  it('deja cada registro en una sola línea', () => {
    expect(formatLine('info', ['[busqueda] uno\ndos'], at)).toBe(
      '- 09:05:07 [busqueda] uno ⏎ dos',
    );
  });
});

describe('exitLine', () => {
  it('dice por qué terminó el proceso anterior', () => {
    expect(
      exitLine({reason: 3, status: 0, importance: 125, timestamp: at.getTime()}),
    ).toBe('[arranque] salida anterior: memoria (lmkd) a las 09:05:07, importancia 125');
    expect(exitLine({reason: 2, status: 9, importance: 100, timestamp: 0})).toBe(
      '[arranque] salida anterior: señal 9, importancia 100',
    );
    expect(exitLine(null)).toBe('[arranque] salida anterior: sin registro');
  });

  it('clock rellena con ceros', () => {
    expect(clock(at)).toBe('09:05:07');
  });
});
