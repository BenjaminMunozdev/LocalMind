/**
 * Parser SSE: el cuerpo llega cortado en cualquier sitio.
 *
 * @format
 */

import {createSseParser, type SseEvent} from '../src/lib/openai/sse';

function parse(chunks: string[]): SseEvent[] {
  const events: SseEvent[] = [];
  const parser = createSseParser(e => events.push(e));
  chunks.forEach(c => parser.push(c));
  parser.end();
  return events;
}

/** Todas las formas de partir `text` en dos trozos. */
function everySplit(text: string): string[][] {
  const out: string[][] = [];
  for (let i = 0; i <= text.length; i++) {
    out.push([text.slice(0, i), text.slice(i)]);
  }
  return out;
}

describe('SSE', () => {
  it('entrega un evento por bloque terminado en línea en blanco', () => {
    expect(parse(['data: {"a":1}\n\ndata: {"a":2}\n\n'])).toEqual([
      {event: 'message', data: '{"a":1}'},
      {event: 'message', data: '{"a":2}'},
    ]);
  });

  it('da lo mismo por dónde se corte el cuerpo', () => {
    const body = 'data: {"x":"hola"}\r\n\r\n: latido\n\ndata: [DONE]\n\n';
    const expected = [
      {event: 'message', data: '{"x":"hola"}'},
      {event: 'message', data: '[DONE]'},
    ];
    for (const split of everySplit(body)) {
      expect(parse(split)).toEqual(expected);
    }
    // Y byte a byte.
    expect(parse(body.split(''))).toEqual(expected);
  });

  it('acepta LF, CRLF y CR como fin de línea', () => {
    expect(parse(['data: a\n\n', 'data: b\r\n\r\n', 'data: c\r\r'])).toEqual([
      {event: 'message', data: 'a'},
      {event: 'message', data: 'b'},
      {event: 'message', data: 'c'},
    ]);
  });

  it('un CRLF partido entre dos trozos es un solo fin de línea', () => {
    // Si el LF del segundo trozo contara como otra línea, el evento se
    // despacharía antes de tiempo, sin la segunda línea de datos.
    expect(parse(['data: uno\r', '\ndata: dos\r\n\r\n'])).toEqual([
      {event: 'message', data: 'uno\ndos'},
    ]);
  });

  it('ignora comentarios, como los latidos de OpenRouter', () => {
    expect(
      parse([': OPENROUTER PROCESSING\n\n', ': OPENROUTER PROCESSING\n\ndata: x\n\n']),
    ).toEqual([{event: 'message', data: 'x'}]);
  });

  it('une varias líneas data con salto de línea', () => {
    expect(parse(['data: a\ndata: b\ndata:c\n\n'])).toEqual([
      {event: 'message', data: 'a\nb\nc'},
    ]);
  });

  it('quita un solo espacio tras los dos puntos', () => {
    expect(parse(['data:  dos espacios\n\n'])).toEqual([
      {event: 'message', data: ' dos espacios'},
    ]);
  });

  it('recoge el nombre del evento', () => {
    expect(parse(['event: error\ndata: {}\n\n'])).toEqual([
      {event: 'error', data: '{}'},
    ]);
  });

  it('descarta un evento sin línea en blanco final: puede ser JSON a medias', () => {
    expect(parse(['data: {"a":1}\n\ndata: {"a":'])).toEqual([
      {event: 'message', data: '{"a":1}'},
    ]);
  });

  it('un bloque sin data no produce evento', () => {
    expect(parse(['id: 3\nretry: 100\n\n'])).toEqual([]);
  });
});
