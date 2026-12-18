/**
 * Títulos automáticos del historial: el primer mensaje que diga algo, sin el
 * saludo del principio.
 *
 * @format
 */

import {titleOf, type StoredBlock} from '../src/lib/chats/format';

const user = (text: string, id = text): StoredBlock => ({id, kind: 'user', text});
const model = (text: string): StoredBlock => ({id: `m-${text}`, kind: 'text', text});

describe('titleOf', () => {
  it('quita el saludo del principio y pone mayúscula', () => {
    expect(titleOf([user('Hola, ¿quién ganó el mundial de ajedrez?')])).toBe(
      '¿Quién ganó el mundial de ajedrez?',
    );
    expect(titleOf([user('hola explicame que es una API REST')])).toBe(
      'Explicame que es una API REST',
    );
    expect(titleOf([user('Buenas tardes! necesito un correo formal')])).toBe(
      'Necesito un correo formal',
    );
    expect(titleOf([user('Hola, ¿qué tal? Quiero comparar planes de celular')])).toBe(
      'Quiero comparar planes de celular',
    );
  });

  it('un mensaje de solo saludos no da título: lo da el siguiente', () => {
    const blocks = [
      user('Hola'),
      model('Hola, ¿en qué puedo ayudarte?'),
      user('cuánto pesa un elefante'),
    ];
    // Sin saludo que quitar, va con las mayúsculas que traiga.
    expect(titleOf(blocks)).toBe('cuánto pesa un elefante');
    expect(titleOf([user('hola, ¿cómo estás?'), user('bien, oye, resume este texto')])).toBe(
      'bien, oye, resume este texto',
    );
  });

  it('si nadie dice más que hola, queda el primero tal cual', () => {
    expect(titleOf([user('Hola'), model('¡Hola!'), user('gracias')])).toBe('Hola');
    expect(titleOf([])).toBe('sin título');
  });

  it('no confunde una pregunta con una cortesía', () => {
    // «¿qué tal te fue?» no cierra en «tal»: se queda.
    expect(titleOf([user('hola, ¿qué tal te fue en la entrevista?')])).toBe(
      '¿Qué tal te fue en la entrevista?',
    );
    // «como» empieza una pregunta de verdad: no es un saludo.
    expect(titleOf([user('como hago un pastel de chocolate')])).toBe(
      'como hago un pastel de chocolate',
    );
    // Sin saludo, el mensaje va igual que antes.
    expect(titleOf([user('Se supone que este modelo es de 36b')])).toBe(
      'Se supone que este modelo es de 36b',
    );
  });

  it('sigue recortando en una palabra con puntos suspensivos', () => {
    const title = titleOf([
      user('Hola, quiero que hagas una comparación de todos los planes de telefonía de mi país'),
    ]);
    expect(title.startsWith('Quiero que hagas una comparación')).toBe(true);
    expect(title.endsWith('…')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(61);
  });
});

describe('esquema 7: los títulos guardados se rehacen una vez', () => {
  function rawStore() {
    const {createMMKV} = require('react-native-mmkv');
    return createMMKV({id: 'localmind'});
  }

  it('cambia los títulos y nada más: ni la fecha ni el orden', () => {
    const store = rawStore();
    store.clearAll();
    store.set('schemaVersion', 6);
    const session = (blocks: StoredBlock[]) =>
      JSON.stringify({blocks, messages: [{role: 'user', content: 'x'}]});
    store.set('chat.session.c1', session([user('Hola'), model('¡Hola!'), user('qué es MTP')]));
    store.set('chat.session.c2', session([user('Hola')]));
    store.set('chat.session.c3', '{roto');
    const meta = (id: string, title: string, updatedAt: number) => ({
      id,
      title,
      updatedAt,
      blocks: 3,
      bytes: 100,
      model: 'q.gguf',
    });
    store.set(
      'chat.index',
      JSON.stringify({
        sessions: [meta('c1', 'Hola', 3000), meta('c2', 'Hola', 2000), meta('c3', 'Viejo', 1000)],
        dropped: 0,
        droppedAt: null,
      }),
    );

    let chats!: typeof import('../src/lib/chats');
    jest.isolateModules(() => {
      chats = require('../src/lib/chats');
    });
    const {sessions} = chats.loadIndex();
    expect(sessions.map(m => [m.id, m.title, m.updatedAt])).toEqual([
      ['c1', 'qué es MTP', 3000],
      ['c2', 'Hola', 2000],
      // Ilegible: se queda con el que tenía.
      ['c3', 'Viejo', 1000],
    ]);
    expect(rawStore().getNumber('schemaVersion')).toBe(7);
  });
});
