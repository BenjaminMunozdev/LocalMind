/**
 * Flujo RAG de useLlamaModel.
 *
 * llama.rn se sustituye por un contexto falso porque el punto a verificar es
 * nuestro control de flujo, no la librería: al detectar [BUSCAR:…] se llama a
 * stopCompletion() y la completion RESUELVE con `interrupted: true` en vez de
 * rechazar. Ese era exactamente el motivo por el que la búsqueda nunca corría.
 *
 * @format
 */

import React, {useEffect} from 'react';
import ReactTestRenderer from 'react-test-renderer';

/* ─── Contexto llama.rn falso y programable ─── */

interface Script {
  tokens: string[];
  /** Texto final que devuelve la completion. */
  text: string;
  /** tok/s que reporta esta completion, para distinguirla de la otra. */
  perSecond?: number;
  /** tokens_evaluated: llena el numerador de la ranura de contexto. */
  evaluated?: number;
}

const mockCompletionCalls: Array<{messages: Array<{role: string; content: string}>}> =
  [];
let mockScripts: Script[] = [];
let mockStopped = false;

const mockContext = {
  gpu: false,
  completion: jest.fn(async (params: any, onToken: (d: any) => void) => {
    mockCompletionCalls.push({messages: params.messages});
    const script = mockScripts.shift();
    if (!script) {
      throw new Error('completion() llamada más veces de las previstas');
    }
    mockStopped = false;
    let emitted = '';
    for (const token of script.tokens) {
      if (mockStopped) {
        break;
      }
      emitted += token;
      onToken({token});
    }
    // Fiel al nativo: una generación abortada resuelve, no rechaza.
    return {
      text: mockStopped ? emitted : script.text,
      interrupted: mockStopped,
      tokens_predicted: script.tokens.length,
      tokens_evaluated: script.evaluated ?? 0,
      timings: {
        predicted_per_second: script.perSecond ?? 0,
        predicted_per_token_ms: 1000 / (script.perSecond ?? 1),
        prompt_ms: 42,
      },
    };
  }),
  stopCompletion: jest.fn(async () => {
    mockStopped = true;
  }),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_params: any, onProgress?: (p: number) => void) => {
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

jest.mock('../src/lib/search/service', () => ({
  PAGE_CHARS_SLOW: 600,
  PAGE_CHARS_FAST: 2400,
  SNIPPET_CHARS_SLOW: 160,
  SNIPPET_CHARS_FAST: 280,
  searchFailure: jest.requireActual('../src/lib/search/service').searchFailure,
  ejecutarBusqueda: jest.fn(
    async () => '[RESULTADO WEB] Título: Noticia | Resumen: pasó algo',
  ),
}));

import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {ejecutarBusqueda} from '../src/lib/search/service';
import {pick} from '@react-native-documents/picker';
import {resetAll, saveMemorySwitches} from '../src/lib/storage';

/* ─── Harness ─── */

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  useEffect(() => {
    llm = hook;
  });
  llm = hook;
  return null;
}

async function mountAndLoadModel() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
  expect(llm.status).toBe('ready');
  return tree;
}

/** Une lo que ve la UI, token a token. */
function collector() {
  const parts: string[] = [];
  return {parts, onToken: (t: string) => parts.push(t)};
}

beforeEach(() => {
  resetAll();
  // Estas pruebas miden el prompt tal cual: la memoria se prueba en memory.test.
  saveMemorySwitches({enabled: false});
  mockCompletionCalls.length = 0;
  mockScripts = [];
  mockStopped = false;
  jest.clearAllMocks();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/1', name: 'modelo.gguf', size: 1024},
  ]);
});

describe('flujo RAG', () => {
  it('si la búsqueda falla, la app lo dice por su cuenta', async () => {
    const tree = await mountAndLoadModel();
    mockScripts = [
      {tokens: ['[BUSCAR:', 'dólar hoy', ']'], text: ''},
      {tokens: ['No pude buscar.'], text: ''},
    ];
    (ejecutarBusqueda as jest.Mock).mockImplementationOnce(
      async () =>
        'La búsqueda "dólar hoy" falló: You.com limitó las consultas gratis y ' +
        'DuckDuckGo bloqueó la consulta. Díselo al usuario en una frase y ' +
        'ofrécele lo que sabes del tema. No vuelvas a buscar.',
    );

    const parts: string[] = [];
    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('cuéntame', t => parts.push(t));
    });

    expect(out).toContain(
      '> [La búsqueda falló: You.com limitó las consultas gratis y DuckDuckGo ' +
        'bloqueó la consulta. La respuesta no trae datos de internet.]',
    );
    expect(out).toContain('No pude buscar.');
    expect(parts.join('')).toBe(out);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('ejecuta la búsqueda al detectar [BUSCAR:…] y continúa la respuesta', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['Déjame ', 'ver. ', '[BUSCAR:', 'noticias hoy', ']'], text: ''},
      {tokens: ['Según ', 'la ', 'búsqueda, ', 'pasó algo.'], text: ''},
    ];

    const {parts} = collector();
    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('cuéntame algo', t => parts.push(t));
    });

    // Dos completions: la interrumpida y la de seguimiento.
    expect(mockCompletionCalls).toHaveLength(2);
    // Un .gguf lee el prompt despacio: el trozo de página va corto.
    expect(ejecutarBusqueda).toHaveBeenCalledWith('noticias hoy', {pageChars: 600, snippetChars: 160}, expect.any(Function));

    const ui = parts.join('');
    expect(ui).toContain('Déjame ver. ');
    expect(ui).toContain('[Buscando información web...]');
    expect(ui).toContain('Según la búsqueda, pasó algo.');
    expect(out).toBe(ui);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('nunca mete [BUSCAR:…] en el contexto del LLM', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['Miro. ', '[BUSCAR:', 'clima', ']'], text: ''},
      {tokens: ['Hace sol.'], text: ''},
    ];

    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('¿y en Valparaíso?', () => {});
    });

    const followUpMessages = mockCompletionCalls[1].messages;
    // El system prompt sí menciona [BUSCAR:…]: es la instrucción. Lo que no
    // puede aparecer es el comando que generó el modelo.
    const conversation = JSON.stringify(
      followUpMessages.filter(m => m.role !== 'system'),
    );
    expect(conversation).not.toContain('BUSCAR');
    expect(conversation).not.toContain('Buscando información web');

    // El turno del asistente guarda solo la prosa.
    expect(followUpMessages).toContainEqual({
      role: 'assistant',
      content: 'Miro. ',
    });
    // Los resultados entran como turno de usuario.
    expect(followUpMessages[followUpMessages.length - 1]).toEqual({
      role: 'user',
      content: '[RESULTADO WEB] Título: Noticia | Resumen: pasó algo',
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('como mucho una búsqueda por turno: el seguimiento no vuelve a disparar', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['[BUSCAR:', 'uno', ']'], text: ''},
      // El modelo reincide en el seguimiento: ni busca ni se ve.
      {tokens: ['No sé, ', '[BUSCAR:', 'dos', ']'], text: ''},
    ];

    const {parts} = collector();
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('pregunta', t => parts.push(t));
    });

    expect(mockCompletionCalls).toHaveLength(2);
    expect(ejecutarBusqueda).toHaveBeenCalledTimes(1);
    expect(ejecutarBusqueda).toHaveBeenCalledWith('uno', {pageChars: 600, snippetChars: 160}, expect.any(Function));
    expect(parts.join('')).toContain('No sé, ');
    expect(parts.join('')).not.toContain('BUSCAR');
    // Había texto además del comando: no hace falta la nota.
    expect(parts.join('')).not.toContain('otra búsqueda');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si el seguimiento es solo otro [BUSCAR:…], lo dice en vez de quedar en blanco', async () => {
    const tree = await mountAndLoadModel();
    mockScripts = [
      {tokens: ['[BUSCAR:', 'uno', ']'], text: ''},
      {tokens: ['[BUSCAR:', 'dos', ']'], text: ''},
    ];

    const {parts} = collector();
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('pregunta', t => parts.push(t));
    });

    expect(ejecutarBusqueda).toHaveBeenCalledTimes(1);
    const shown = parts.join('');
    expect(shown).not.toContain('BUSCAR');
    expect(shown).toContain('El modelo pidió otra búsqueda: se hace una por turno.');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('distingue el stop del usuario de una interrupción por búsqueda', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [{tokens: ['Voy ', 'escribiendo', ' y sigo'], text: ''}];

    const parts: string[] = [];
    await ReactTestRenderer.act(async () => {
      const pending = llm.sendMessage('hola', t => {
        parts.push(t);
        if (t === 'escribiendo') {
          // El usuario pulsa detener a mitad de la generación.
          llm.stopGeneration();
        }
      });
      await pending;
    });

    // Una sola completion y ninguna búsqueda.
    expect(mockCompletionCalls).toHaveLength(1);
    expect(ejecutarBusqueda).not.toHaveBeenCalled();
    expect(parts.join('')).toBe('Voy escribiendo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('reporta los timings de la segunda completion en un turno con RAG', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['[BUSCAR:', 'algo', ']'], text: '', perSecond: 11},
      {tokens: ['La ', 'respuesta.'], text: '', perSecond: 22},
    ];

    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('pregunta', () => {});
    });

    // 22, no 11: es la respuesta que el usuario está leyendo.
    expect(llm.lastStats).not.toBeNull();
    expect(llm.lastStats!.tokensPerSecond).toBe(22);
    expect(llm.lastStats!.partial).toBe(false);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('marca el dato como parcial si el usuario detuvo, sin ocultarlo', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['Voy ', 'escribiendo', ' y sigo'], text: '', perSecond: 15},
    ];

    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('hola', t => {
        if (t === 'escribiendo') {
          llm.stopGeneration();
        }
      });
    });

    expect(llm.lastStats).not.toBeNull();
    expect(llm.lastStats!.partial).toBe(true);
    expect(llm.lastStats!.tokensPerSecond).toBe(15);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('llena la ranura de contexto con tokens_evaluated y el n_ctx efectivo', async () => {
    const tree = await mountAndLoadModel();

    // Sin generar todavía: hay ventana, pero nada evaluado.
    expect(llm.contextUsage).not.toBeNull();
    expect(llm.contextUsage!.used).toBe(0);
    expect(llm.contextUsage!.total).toBeGreaterThan(0);

    mockScripts = [{tokens: ['hola'], text: '', evaluated: 1234}];
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('hola', () => {});
    });

    expect(llm.contextUsage!.used).toBe(1234);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('en un turno con RAG cuenta el contexto de la segunda completion', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['[BUSCAR:', 'algo', ']'], text: '', evaluated: 100},
      {tokens: ['ya'], text: '', evaluated: 900},
    ];

    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('pregunta', () => {});
    });

    expect(llm.contextUsage!.used).toBe(900);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('expone memoria del proceso, no del modelo', async () => {
    const tree = await mountAndLoadModel();

    expect(llm.processMemory).not.toBeNull();
    expect(typeof llm.processMemory!.usedBytes).toBe('number');
    expect(typeof llm.processMemory!.totalBytes).toBe('number');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('cierra el turno si el modelo se libera durante la búsqueda', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [
      {tokens: ['Miro. ', '[BUSCAR:', 'clima', ']'], text: '', evaluated: 7},
      // Un segundo guión que no debe llegar a usarse.
      {tokens: ['no debería verse'], text: ''},
    ];

    // Borrar el modelo cargado libera el contexto en el acto. Aquí ocurre
    // justo mientras corre la búsqueda, que es lo único del turno que pasa
    // fuera del contexto nativo.
    (ejecutarBusqueda as jest.Mock).mockImplementationOnce(async () => {
      await llm.releaseModel();
      return '[RESULTADO WEB] da igual';
    });

    const parts: string[] = [];
    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('¿y en Valparaíso?', t => parts.push(t));
    });

    // Ni excepción ni segunda completion contra un contexto liberado.
    expect(mockCompletionCalls).toHaveLength(1);
    expect(out).toContain('Miro. ');
    expect(out).toContain('Modelo liberado durante la búsqueda');
    expect(parts.join('')).toBe(out);

    // La métrica que queda es la de la primera completion, marcada parcial.
    expect(llm.lastStats?.partial).toBe(true);
    expect(llm.status).toBe('idle');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el motor recibe {fecha} relleno, y el ajuste guarda el hueco', async () => {
    const tree = await mountAndLoadModel();
    await ReactTestRenderer.act(async () => {
      llm.updateSettings({systemPrompt: 'Hoy es {fecha}.'});
    });
    mockScripts = [{tokens: ['Hola.'], text: ''}];

    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('hola', () => {});
    });

    const system = mockCompletionCalls[0].messages[0];
    expect(system.role).toBe('system');
    expect(system.content).not.toContain('{fecha}');
    expect(system.content).toMatch(/^Hoy es \S+ \d+ de \S+ de \d{4}\.$/);
    expect(llm.settings.systemPrompt).toBe('Hoy es {fecha}.');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una respuesta sin comando termina en una sola completion', async () => {
    const tree = await mountAndLoadModel();

    mockScripts = [{tokens: ['Respuesta ', 'directa.'], text: ''}];

    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('hola', () => {});
    });

    expect(mockCompletionCalls).toHaveLength(1);
    expect(ejecutarBusqueda).not.toHaveBeenCalled();
    expect(out).toBe('Respuesta directa.');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('las fuentes de la búsqueda quedan para la respuesta de ese turno', async () => {
    const tree = await mountAndLoadModel();
    const sources = [{title: 'Dólar hoy', url: 'https://ejemplo.cl/dolar'}];
    (ejecutarBusqueda as jest.Mock).mockImplementationOnce(
      async (_q: string, _o: unknown, onSources?: (s: typeof sources) => void) => {
        onSources?.(sources);
        return '[RESULTADO WEB] Título: Dólar hoy | Resumen: $1.028';
      },
    );
    mockScripts = [{tokens: ['Está a $1.028.'], text: ''}];
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('¿A cuánto está el dólar hoy en Chile?', () => {});
    });
    expect(llm.turnSources()).toEqual(sources);

    // El turno siguiente, sin búsqueda, no hereda las fuentes.
    mockScripts = [{tokens: ['De nada.'], text: ''}];
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('gracias', () => {});
    });
    expect(llm.turnSources()).toBeNull();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el registro anota el inicio del turno', async () => {
    const tree = await mountAndLoadModel();
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    mockScripts = [{tokens: ['Hola.'], text: ''}];
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('hola', () => {});
    });
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^\[turno\] empieza · .* · 4 car\./));
    info.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una pregunta de datos de hoy busca antes de preguntarle al modelo', async () => {
    const tree = await mountAndLoadModel();
    mockScripts = [{tokens: ['El dólar ', 'está a $1.028.'], text: ''}];

    const parts: string[] = [];
    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('¿A cuánto está el dólar hoy en Chile?', t => parts.push(t));
    });

    // Una sola completion, con la pregunta y los resultados en el mismo
    // mensaje: el modelo no tiene que pedir la búsqueda.
    expect(ejecutarBusqueda).toHaveBeenCalledWith(
      'A cuánto está el dólar hoy en Chile',
      {pageChars: 600, snippetChars: 160},
      expect.any(Function),
    );
    expect(mockCompletionCalls).toHaveLength(1);
    const messages = mockCompletionCalls[0].messages;
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toBe(
      '¿A cuánto está el dólar hoy en Chile?\n\n[RESULTADO WEB] Título: Noticia | Resumen: pasó algo',
    );
    expect(out).toBe('\n> [Buscando información web...]\nEl dólar está a $1.028.');
    expect(parts.join('')).toBe(out);

    // El historial guarda la pregunta con sus resultados y la respuesta.
    mockScripts = [{tokens: ['De nada.'], text: ''}];
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('gracias', () => {});
    });
    expect(mockCompletionCalls[1].messages.slice(1).map(m => m.role)).toEqual([
      'user',
      'assistant',
      'user',
    ]);
    expect(ejecutarBusqueda).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si el modelo pide otra búsqueda tras la automática, no se hace', async () => {
    const tree = await mountAndLoadModel();
    mockScripts = [{tokens: ['[BUSCAR:', 'otra', ']'], text: ''}];
    let out = '';
    await ReactTestRenderer.act(async () => {
      out = await llm.sendMessage('¿quién ganó el partido de ayer?', () => {});
    });
    expect(ejecutarBusqueda).toHaveBeenCalledTimes(1);
    expect(out).not.toContain('BUSCAR');
    expect(out).toContain('El modelo pidió otra búsqueda: se hace una por turno.');
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
