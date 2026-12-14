/**
 * @format
 */

import {splitInline, splitSegments} from '../src/lib/segments';

describe('splitSegments', () => {
  it('devuelve un único segmento cuando no hay vallas', () => {
    expect(splitSegments('hola qué tal')).toEqual([
      {kind: 'text', text: 'hola qué tal'},
    ]);
  });

  it('no devuelve nada para texto vacío', () => {
    expect(splitSegments('')).toEqual([]);
  });

  it('separa prosa y código conservando el lenguaje', () => {
    const out = splitSegments('Mira:\n```python\nx = 1\n```\nYa está.');

    expect(out).toEqual([
      {kind: 'text', text: 'Mira:'},
      {kind: 'code', lang: 'python', code: 'x = 1'},
      {kind: 'text', text: 'Ya está.'},
    ]);
  });

  it('trata una valla sin cerrar como código hasta el final', () => {
    // Es el caso del streaming: el bloque llega a medias y debe verse ya
    // como bloque, no como prosa que salta a bloque al cerrarse.
    const out = splitSegments('Toma:\n```ts\nconst a = 1');

    expect(out).toEqual([
      {kind: 'text', text: 'Toma:'},
      {kind: 'code', lang: 'ts', code: 'const a = 1'},
    ]);
  });

  it('acepta vallas sin lenguaje', () => {
    const out = splitSegments('```\nsuelto\n```');
    expect(out).toEqual([{kind: 'code', lang: '', code: 'suelto'}]);
  });

  it('conserva las líneas en blanco dentro del código', () => {
    const out = splitSegments('```py\na = 1\n\nb = 2\n```');
    expect(out).toEqual([{kind: 'code', lang: 'py', code: 'a = 1\n\nb = 2'}]);
  });

  it('descarta la prosa que solo son espacios', () => {
    const out = splitSegments('```py\na\n```\n   \n');
    expect(out).toEqual([{kind: 'code', lang: 'py', code: 'a'}]);
  });

  it('maneja varios bloques seguidos', () => {
    const out = splitSegments('```a\n1\n```\nmedio\n```b\n2\n```');
    expect(out.map(s => s.kind)).toEqual(['code', 'text', 'code']);
  });
});

describe('avisos y markdown en línea', () => {
  it('el aviso es su propio segmento, sin «> [» ni «]»', () => {
    expect(splitSegments('\n> [Buscando información web...]\nGanó **X**.')).toEqual([
      {kind: 'notice', text: 'Buscando información web...'},
      {kind: 'text', text: 'Ganó **X**.'},
    ]);
  });

  it('dentro de un bloque de código, «> [» es código', () => {
    expect(splitSegments('```\n> [x]\n```')).toEqual([{kind: 'code', lang: '', code: '> [x]'}]);
  });

  it('una negrita a medio llegar se queda literal hasta cerrarse', () => {
    expect(splitInline('ganó **Javokhir')).toEqual([{kind: 'plain', text: 'ganó **Javokhir'}]);
    expect(splitInline('ganó **Javokhir**')).toEqual([
      {kind: 'plain', text: 'ganó '},
      {kind: 'strong', text: 'Javokhir'},
    ]);
  });
});
