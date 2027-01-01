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

  it('al terminar lee de antemano la conversación con la respuesta', async () => {
    const engine = {...fakeEngine(['bien']), prepare: jest.fn(async () => {})};
    const {deps, turn} = setup(engine);
    await turn.run({text: 'hola', onToken: () => {}, turnId: 'u-1'});
    expect(engine.prepare).toHaveBeenCalledTimes(1);
    const [[request]] = engine.prepare.mock.calls as any[];
    expect(request.messages).toEqual([
      {role: 'system', content: 'eres útil'},
      {role: 'user', content: 'hola'},
      {role: 'assistant', content: 'bien'},
    ]);
    // Con otro motor ya cargado no hay nada que preparar.
    deps.onEnd.mockImplementation(() => {
      deps.engine = () => null as any;
    });
    await turn.run({text: 'otra', onToken: () => {}});
    expect(engine.prepare).toHaveBeenCalledTimes(1);
  });

  it('al abrir un chat pide lo mismo que leyó al terminar', async () => {
    const engine = {...fakeEngine(['bien']), prepare: jest.fn(async () => {})};
    const {turn} = setup(engine);
    await turn.run({text: 'hola', onToken: () => {}, turnId: 'u-1'});
    await turn.opened();
    const [[read], [opened, opening]] = engine.prepare.mock.calls as any[];
    expect(opened).toEqual(read);
    expect(opening).toBe(true);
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

  it('si los resultados no caben en la ventana, lo dice en vez de quedar en blanco', async () => {
    const engine = fakeEngine(['[BUSCAR:ventas por región]', '']);
    const complete = engine.complete.bind(engine);
    engine.complete = async (req, onDelta) => {
      const r = await complete(req, onDelta);
      return engine.calls === 2 ? {...r, stopReason: 'contextFull' as const} : r;
    };
    const {turn} = setup(engine);
    const shown = await turn.run({text: 'qué región vendió más', onToken: () => {}});
    expect(shown).toContain('no cupieron en la ventana');
  });

  it('con un documento en la conversación no sigue la búsqueda que pide el modelo', async () => {
    const engine = fakeEngine(['[BUSCAR:ventas de la cooperativa]', 'según el documento, Maule']);
    const {deps, turn, history} = setup(engine);
    const file = {name: 'informe.docx', path: '/a/1.txt', size: 2000, kind: 'docx' as const, chars: 10};
    const shown = await turn.run({
      text: 'qué región vendió más',
      files: [file],
      onToken: () => {},
    });
    expect(deps.search).not.toHaveBeenCalled();
    expect(shown).toContain('No busqué en internet');
    expect(shown).toContain('según el documento, Maule');
    expect(history().at(-2)?.content).toContain('responde solo con el documento');
  });

  it('si el usuario pide un word, el modelo recibe la instrucción y el historial no', async () => {
    const seen: string[] = [];
    const engine = fakeEngine(['# Informe']);
    const complete = engine.complete.bind(engine);
    engine.complete = async (req: any, onDelta) => {
      seen.push(req.messages.at(-1).content);
      return complete(req, onDelta);
    };
    const {turn, history} = setup(engine);
    await turn.run({text: 'hazme un word de ventas', onToken: () => {}});
    expect(seen[0]).toContain('archivo Word');
    expect(history()[1].content).toBe('hazme un word de ventas');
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

describe('respaldo de proveedores', () => {
  const {ProviderError} = require('../src/lib/openai/errors');

  /** Un remoto que falla con `kind` antes de escribir, o a mitad si `after`. */
  function failing(kind: string, after = '') {
    return {
      kind: 'remote' as const,
      acceptsImages: false,
      calls: 0,
      async complete(
        _req: unknown,
        onDelta: (d: {content?: string}) => void,
      ) {
        this.calls++;
        if (after) {
          onDelta({content: after});
        }
        throw new ProviderError(kind, `falló ${kind}`);
      },
      stop: jest.fn(async () => {}),
      whenIdle: async () => {},
      release: async () => {},
    };
  }
  // El mismo objeto: el contador de llamadas vive en él.
  const remote = (answers: string[]) =>
    Object.assign(fakeEngine(answers), {
      kind: 'remote',
    }) as unknown as ChatEngine & {
      calls: number;
    };

  function withChain(primary: ChatEngine, chain: ChatEngine[]) {
    const ctx = setup(primary);
    const names = new Map<ChatEngine, string>([
      [primary, 'groq'],
      ...chain.map((e, i) => [e, `respaldo${i + 1}`] as [ChatEngine, string]),
    ]);
    const deps: TurnDeps = {
      ...ctx.deps,
      fallbacks: jest.fn(() => [...chain]),
      engineLabel: (e: ChatEngine) => names.get(e) ?? '?',
    };
    return {...ctx, deps, turn: createTurnCoordinator(deps)};
  }

  it('si el del turno falla antes de escribir, sigue con el siguiente y lo avisa', async () => {
    const backup = remote(['hola desde el respaldo']);
    const {turn, history} = withChain(failing('credits'), [backup]);
    const tokens: string[] = [];
    const shown = await turn.run({
      text: 'hola',
      onToken: t => tokens.push(t),
    });

    const notice = '\n> [groq falló (sin saldo) · sigue con respaldo1]\n';
    expect(shown).toBe(notice + 'hola desde el respaldo');
    expect(tokens.join('')).toBe(shown);
    // El aviso es de la app: no entra en lo que lee el modelo.
    expect(history().at(-1)).toEqual({
      role: 'assistant',
      content: 'hola desde el respaldo',
    });
  });

  it('recorre la cadena en orden y, si todos fallan, deja el último error', async () => {
    const second = failing('rateLimit');
    const third = failing('server');
    const {turn} = withChain(failing('network'), [second, third]);
    await expect(turn.run({text: 'hola', onToken: () => {}})).rejects.toThrow(
      'probé groq, respaldo1, respaldo2 y fallaron todos. el último: falló server',
    );
    expect(second.calls).toBe(1);
    expect(third.calls).toBe(1);
  });

  it('no cambia si el fallo llega con la respuesta a medias', async () => {
    const backup = remote(['no debería']);
    const {turn} = withChain(failing('network', 'empezó a '), [backup]);
    await expect(turn.run({text: 'hola', onToken: () => {}})).rejects.toThrow(
      'falló network',
    );
    expect(backup.calls).toBe(0);
  });

  it('una petición mal formada no salta al siguiente', async () => {
    const backup = remote(['no debería']);
    const {turn, deps} = withChain(failing('badRequest'), [backup]);
    await expect(turn.run({text: 'hola', onToken: () => {}})).rejects.toThrow(
      'falló badRequest',
    );
    expect(deps.fallbacks).not.toHaveBeenCalled();
  });

  it('tras una búsqueda responde el respaldo que funcionó', async () => {
    const backup = remote(['[BUSCAR:clima]', 'hace sol']);
    const {turn} = withChain(failing('timeout'), [backup]);
    const shown = await turn.run({text: 'hola', onToken: () => {}});
    expect(backup.calls).toBe(2);
    expect(shown).toContain('no respondió');
    expect(shown).toContain('hace sol');
  });
});

describe('enlace del usuario', () => {
  it('lee la página antes de preguntar y la pone junto a la pregunta', async () => {
    const engine = fakeEngine(['resumen listo']);
    const {deps, history} = setup(engine);
    const readLink = jest.fn(async () => ({message: 'contenido de la página', ok: true}));
    const linked = createTurnCoordinator({...deps, readLink});
    const shown = await linked.run({
      text: 'resume esto https://www.ejemplo.cl/nota?x=1.',
      onToken: () => {},
    });

    expect(readLink).toHaveBeenCalledWith('https://www.ejemplo.cl/nota?x=1', expect.any(Object));
    expect(deps.search).not.toHaveBeenCalled();
    expect(shown).toContain('[Leyendo ejemplo.cl...]');
    expect(shown).toContain('resumen listo');
    expect(history().find(m => m.role === 'user')?.content).toContain('contenido de la página');
  });

  it('si no pudo leerla, lo avisa y el modelo responde igual', async () => {
    const {deps} = setup(fakeEngine(['no pude abrirla']));
    const readLink = jest.fn(async () => ({message: 'no se pudo', ok: false}));
    const shown = await createTurnCoordinator({...deps, readLink}).run({
      text: 'https://ejemplo.cl',
      onToken: () => {},
    });
    expect(shown).toContain('No pude leer la página');
    expect(shown).toContain('no pude abrirla');
  });
});
