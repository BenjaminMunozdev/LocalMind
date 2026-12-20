/**
 * Editar y regenerar: el historial del modelo se recorta justo antes de un
 * turno, con búsquedas en medio, en conversaciones viejas sin marcas y
 * cuando el turno ya salió de la ventana.
 *
 * @format
 */

import type {ChatMessage} from '../src/lib/chat/types';
import {rewindHistory} from '../src/lib/chats';
import {buildRequest} from '../src/lib/prompt';
import {withResultsInQuestion} from '../src/lib/search/turn';

const SYS: ChatMessage = {role: 'system', content: 'prompt'};
const u = (content: string, turn?: string): ChatMessage => ({role: 'user', content, ...(turn ? {turn} : {})});
const a = (content: string, turn?: string): ChatMessage => ({
  role: 'assistant',
  content,
  ...(turn ? {turn} : {}),
});

describe('rewindHistory', () => {
  it('corta en el primer mensaje del turno, aunque haya búsquedas en medio', () => {
    const history = [
      SYS,
      u('hola', 'u-1'),
      a('¡hola!', 'u-1'),
      u('quién ganó ayer', 'u-3'),
      a('[BUSCAR: partido ayer]', 'u-3'),
      // El resultado de la búsqueda entra como mensaje del usuario.
      u('resultados: 2-1', 'u-3'),
      a('ganó el local 2-1', 'u-3'),
      u('y el próximo', 'u-5'),
      a('el sábado', 'u-5'),
    ];
    const turns = [
      {id: 'u-3', text: 'quién ganó ayer'},
      {id: 'u-5', text: 'y el próximo'},
    ];
    expect(rewindHistory(history, turns, {id: 'u-1', text: 'hola'})).toEqual([
      SYS,
      u('hola', 'u-1'),
      a('¡hola!', 'u-1'),
    ]);
    // Regenerar la última: solo se va su turno.
    expect(rewindHistory(history, [turns[1]], turns[0])).toEqual(history.slice(0, 7));
  });

  it('en una conversación sin marcas reconoce la pregunta por su texto', () => {
    const history = [
      SYS,
      u('hola'),
      a('¡hola!'),
      // Búsqueda previa: la pregunta con los resultados detrás.
      u('quién ganó ayer\n\nresultados: 2-1'),
      a('ganó el local'),
      u('hola'),
      a('¿algo más?'),
    ];
    const turns = [
      {id: 'u-3', text: 'quién ganó ayer'},
      {id: 'u-5', text: 'hola'},
    ];
    expect(rewindHistory(history, turns, {id: 'u-1', text: 'hola'})).toEqual(history.slice(0, 3));
    // Dos preguntas iguales: regenerar la última no toca la primera.
    expect(rewindHistory(history, [turns[1]], turns[0])).toEqual(history.slice(0, 5));
  });

  it('mezcla mensajes viejos sin marca y nuevos con marca', () => {
    const history = [SYS, u('antes'), a('vieja'), u('después', 'u-9'), a('nueva', 'u-9')];
    expect(
      rewindHistory(history, [
        {id: 'u-1', text: 'antes'},
        {id: 'u-9', text: 'después'},
      ]),
    ).toEqual([SYS]);
    expect(rewindHistory(history, [{id: 'u-9', text: 'después'}], {id: 'u-1', text: 'antes'})).toEqual(
      history.slice(0, 3),
    );
  });

  it('un turno que salió de la ventana se lleva todo menos el prompt', () => {
    // u-1 ya no está: la ventana lo recortó por el principio.
    const history = [SYS, a('respuesta huérfana', 'u-1'), u('dos', 'u-3'), a('r2', 'u-3')];
    expect(
      rewindHistory(history, [
        {id: 'u-0', text: 'uno'},
        {id: 'u-3', text: 'dos'},
      ]),
    ).toEqual([SYS]);
  });

  it('un turno que falló antes de apuntarse no se lleva lo anterior', () => {
    // u-3 dio error sin llegar al historial; u-1 sigue ahí.
    const history = [SYS, u('uno', 'u-1'), a('r1', 'u-1')];
    expect(rewindHistory(history, [{id: 'u-3', text: 'dos'}], {id: 'u-1', text: 'uno'})).toEqual(
      history,
    );
  });
});

describe('la marca de turno es de la app', () => {
  it('no viaja en la petición al motor', () => {
    const request = buildRequest([SYS, u('hola', 'u-1'), a('¡hola!', 'u-1')], {
      temperature: 0.7,
      enableThinking: false,
    });
    expect(request.messages.some(m => 'turn' in m)).toBe(false);
    expect(request.messages[1]).toEqual({role: 'user', content: 'hola'});
  });

  it('la búsqueda previa conserva la marca y las imágenes de la pregunta', () => {
    const merged = withResultsInQuestion(
      [SYS, {role: 'user', content: 'qué es esto', images: ['/img/a.jpg'], turn: 'u-1'}],
      'qué es esto',
      'resultados',
    );
    expect(merged?.[1]).toEqual({
      role: 'user',
      content: 'qué es esto\n\nresultados',
      images: ['/img/a.jpg'],
      turn: 'u-1',
    });
  });
});
