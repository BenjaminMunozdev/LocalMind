/**
 * Separación de un bloque <think> al principio del contenido.
 *
 * @format
 */

import {createThinkSplitter} from '../src/lib/openai/think';

function run(chunks: string[]) {
  const splitter = createThinkSplitter();
  let content = '';
  let reasoning = '';
  for (const c of chunks) {
    const out = splitter.push(c);
    content += out.content;
    reasoning += out.reasoning;
  }
  const out = splitter.end();
  return {content: content + out.content, reasoning: reasoning + out.reasoning};
}

describe('think', () => {
  it('sin etiqueta, todo es contenido', () => {
    expect(run(['Hola', ' mundo'])).toEqual({content: 'Hola mundo', reasoning: ''});
  });

  it('separa el bloque inicial y descarta el salto que lo sigue', () => {
    expect(run(['<think>pienso</think>\n\nRespuesta'])).toEqual({
      content: 'Respuesta',
      reasoning: 'pienso',
    });
  });

  it('da lo mismo por dónde se partan las etiquetas', () => {
    const text = '  <think>a ver</think>\nListo.';
    for (let i = 0; i <= text.length; i++) {
      for (let j = i; j <= text.length; j++) {
        expect(run([text.slice(0, i), text.slice(i, j), text.slice(j)])).toEqual({
          content: 'Listo.',
          reasoning: 'a ver',
        });
      }
    }
  });

  it('un <think> a mitad de respuesta es texto', () => {
    expect(run(['Usa la etiqueta <think> así.'])).toEqual({
      content: 'Usa la etiqueta <think> así.',
      reasoning: '',
    });
  });

  it('algo que empieza como la etiqueta y no lo es, es texto', () => {
    expect(run(['<th', 'is is fine'])).toEqual({content: '<this is fine', reasoning: ''});
    expect(run(['<th'])).toEqual({content: '<th', reasoning: ''});
  });

  it('un stream cortado dentro del bloque deja todo como razonamiento', () => {
    expect(run(['<think>a medias </thi'])).toEqual({
      content: '',
      reasoning: 'a medias </thi',
    });
  });

  it('el espacio tras el cierre se descarta aunque llegue en otro trozo', () => {
    expect(run(['<think>x</think>', '\n', '\n', 'Hola'])).toEqual({
      content: 'Hola',
      reasoning: 'x',
    });
  });
});
