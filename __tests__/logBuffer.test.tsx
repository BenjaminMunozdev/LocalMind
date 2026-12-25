/**
 * Registro visible: el búfer de líneas y su pantalla.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import Log from '../src/screens/Log';
import {
  MAX_RECENT,
  addLogLine,
  clearLog,
  filterLog,
  logText,
  parseLine,
  recentLog,
} from '../src/lib/logBuffer';

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  const walk = (node: any): string => {
    if (node == null) {
      return '';
    }
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(walk).join(' ');
    }
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

beforeEach(() => clearLog());

describe('parseLine', () => {
  it('separa hora, nivel, etiqueta y texto', () => {
    expect(parseLine('- 09:05:07 AVISO [turno] gemma · error: sin red', 0)).toEqual({
      id: 0,
      time: '09:05:07',
      tag: 'turno',
      level: 'aviso',
      text: 'gemma · error: sin red',
    });
    expect(parseLine('- 09:05:07 ERROR algo falló', 1)).toMatchObject({
      tag: null,
      level: 'error',
      text: 'algo falló',
    });
  });

  it('descarta lo que no es una línea del registro', () => {
    expect(parseLine('\n## 2026-12-25 arranque', 0)).toBeNull();
  });
});

describe('búfer', () => {
  it('guarda solo las últimas líneas', () => {
    for (let i = 0; i < MAX_RECENT + 5; i++) {
      addLogLine(`- 10:00:00 [turno] ${i}`);
    }
    const log = recentLog();
    expect(log).toHaveLength(MAX_RECENT);
    expect(log[0].text).toBe('5');
    expect(log[log.length - 1].text).toBe(String(MAX_RECENT + 4));
  });

  it('filtra por etiqueta, por errores y esconde el ruido de diagnóstico', () => {
    addLogLine('- 10:00:00 [busqueda] results q="clima"');
    addLogLine('- 10:00:01 [historial] abre (gesto)');
    addLogLine('- 10:00:02 AVISO [modelo] falló la carga');
    addLogLine('- 10:00:03 [app] background');
    const log = recentLog();
    expect(filterLog(log, 'todo').map(e => e.tag)).toEqual(['busqueda', 'modelo']);
    expect(filterLog(log, 'busqueda')).toHaveLength(1);
    expect(filterLog(log, 'errores').map(e => e.tag)).toEqual(['modelo']);
  });

  it('copia en orden, una línea por registro', () => {
    addLogLine('- 10:00:00 [busqueda] uno');
    addLogLine('- 10:00:01 AVISO [turno] dos');
    expect(logText(recentLog())).toBe('10:00:00 [busqueda] uno\n10:00:01 aviso [turno] dos');
  });
});

describe('pantalla', () => {
  it('muestra lo nuevo arriba, se actualiza sola y filtra', async () => {
    addLogLine('- 10:00:00 [busqueda] primera búsqueda');
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(<Log onClose={() => {}} />);
    });
    await act(async () => {
      addLogLine('- 10:00:05 [modelo] cargado gemma');
    });
    const text = textOf(tree);
    expect(text.indexOf('cargado gemma')).toBeLessThan(text.indexOf('primera búsqueda'));

    await act(async () => {
      tree.root.findByProps({testID: 'log-filter-busqueda'}).props.onPress();
    });
    expect(textOf(tree)).toContain('primera búsqueda');
    expect(textOf(tree)).not.toContain('cargado gemma');
  });

  it('sin líneas lo dice', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(<Log onClose={() => {}} />);
    });
    expect(textOf(tree)).toContain('todavía no hay nada en esta sesión');
  });
});
