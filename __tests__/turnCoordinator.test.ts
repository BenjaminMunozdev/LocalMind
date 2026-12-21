/**
 * El coordinador del turno sin React: un motor falso que responde lo que se
 * le dice, y un historial en un arreglo.
 */

import type {ChatEngine, ChatMessage, ChatResult} from '../src/lib/chat/types';
import {createTurnCoordinator, type TurnDeps} from '../src/lib/turn';

function result(content: string): ChatResult {
  return {
    content,
    reasoning: '',
    toolCalls: [],
    interrupted: false,
    stopReason: 'eos',
    contextTokens: 42,
    timing: {tokensPerSecond: 10, msPerToken: 100, promptMs: 5, tokensPredicted: 3},
  };
}

/** Cada completion escribe la siguiente respuesta de la lista. */
function fakeEngine(answers: string[]): ChatEngine & {calls: number} {
  const engine = {
    kind: 'local' as const,
    acceptsImages: false,
    calls: 0,
    async complete(_req: unknown, onDelta: (d: {content?: string}) => void) {
      const text = answers[engine.calls++] ?? '';
      onDelta({content: text});
      return result(text);
    },
    stop: jest.fn(async () => {}),
    whenIdle: async () => {},
    release: async () => {},
  };
  return engine;
}

function setup(engine: ChatEngine | null) {
  let history: ChatMessage[] = [{role: 'system', content: 'eres útil'}];
  const deps = {
    engine: () => engine,
    history: {get: () => history, set: (m: ChatMessage[]) => (history = m)},
    lowMemory: () => false,
    requestOptions: () => ({temperature: 0.7, enableThinking: false}),
    search: jest.fn(async (q: string) => `resultados de ${q}`),
    modelName: () => 'falso',
    onDropped: jest.fn(),
    onStats: jest.fn(),
    onStart: jest.fn(),
    onEnd: jest.fn(),
  } satisfies TurnDeps;
  return {deps, turn: createTurnCoordinator(deps), history: () => history};
}

beforeEach(() => jest.spyOn(console, 'info').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('coordinador del turno', () => {
  it('apunta la pregunta y la respuesta, y avisa al empezar y al terminar', async () => {
    const {deps, turn, history} = setup(fakeEngine(['hola, ¿qué tal?']));
    const tokens: string[] = [];
    const shown = await turn.run({text: 'hola', onToken: t => tokens.push(t)});

    expect(shown).toBe('hola, ¿qué tal?');
    expect(tokens.join('')).toBe('hola, ¿qué tal?');
    expect(history().map(m => [m.role, m.content])).toEqual([
      ['system', 'eres útil'],
      ['user', 'hola'],
      ['assistant', 'hola, ¿qué tal?'],
    ]);
    expect(deps.onStart).toHaveBeenCalledWith(expect.anything(), 'turn');
    expect(deps.onEnd).toHaveBeenCalledWith(expect.anything(), 'turn');
    expect(deps.onStats).toHaveBeenLastCalledWith(
      expect.objectContaining({origin: 'local', stopReason: 'eos', partial: false}),
      42,
    );
    expect(turn.busy).toBe(false);
  });

  it('busca cuando el modelo lo pide y responde con los resultados', async () => {
    const engine = fakeEngine(['[BUSCAR:clima en santiago]', 'hace sol']);
    const {deps, turn, history} = setup(engine);
    const shown = await turn.run({text: 'hola', onToken: () => {}});

    expect(deps.search).toHaveBeenCalledWith('clima en santiago', expect.any(Object));
    expect(engine.calls).toBe(2);
    expect(shown).toContain('hace sol');
    expect(history().at(-1)).toEqual({role: 'assistant', content: 'hace sol'});
    // El comando nunca entra en el historial.
    expect(history().some(m => (m.content ?? '').includes('[BUSCAR:'))).toBe(false);
  });

  it('si el modelo copia la consulta de ejemplo, busca lo que preguntó el usuario', async () => {
    const engine = fakeEngine(['[BUSCAR:consulta corta]', 'listo']);
    const {deps, turn} = setup(engine);
    await turn.run({text: '¿cuánto cuesta el dólar?', onToken: () => {}});

    expect(deps.search).toHaveBeenCalledWith('cuánto cuesta el dólar', expect.any(Object));
  });

  it('no deja empezar otro turno mientras hay uno en curso', async () => {
    const {turn} = setup(fakeEngine(['uno']));
    const first = turn.run({text: 'a', onToken: () => {}});
    await expect(turn.run({text: 'b', onToken: () => {}})).rejects.toThrow(
      'Ya hay una generación en curso',
    );
    await first;
  });

  it('sin modelo, o con una imagen que el modelo no lee, ni empieza', async () => {
    await expect(setup(null).turn.run({text: 'a', onToken: () => {}})).rejects.toThrow(
      'No hay modelo cargado',
    );
    const {deps, turn} = setup(fakeEngine([]));
    await expect(
      turn.run({text: 'a', onToken: () => {}, images: ['file:///x.jpg']}),
    ).rejects.toThrow('este modelo no lee imágenes');
    expect(deps.onStart).not.toHaveBeenCalled();
  });

  it('si el motor falla, borra las métricas y termina igual', async () => {
    const engine = fakeEngine([]);
    engine.complete = async () => {
      throw new Error('se cayó');
    };
    const {deps, turn} = setup(engine);
    await expect(turn.run({text: 'a', onToken: () => {}})).rejects.toThrow('se cayó');
    expect(deps.onStats).toHaveBeenLastCalledWith(null);
    expect(deps.onEnd).toHaveBeenCalled();
    expect(turn.busy).toBe(false);
  });

  it('una completion aparte no toca el historial', async () => {
    const {deps, turn, history} = setup(fakeEngine(['e4']));
    const res = await turn.aside({messages: [{role: 'user', content: 'jugada'}]} as any);
    expect(res.content).toBe('e4');
    expect(history()).toHaveLength(1);
    expect(deps.onStart).toHaveBeenCalledWith(expect.anything(), 'aside');
  });

  it('parar solo llega al motor si hay algo en curso', async () => {
    const engine = fakeEngine(['x']);
    const {turn} = setup(engine);
    await turn.stop();
    expect(engine.stop).not.toHaveBeenCalled();
  });
});
