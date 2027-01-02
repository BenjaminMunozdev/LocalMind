/**
 * Motor local detrás del contrato común.
 *
 * El flujo del turno ya lo cubren ragFlow, reasoning y settingsFlow a través
 * del hook. Aquí va lo que el contrato añade y el hook todavía no usa: las
 * herramientas, el contenido nulo, la espera a la completion en vuelo y el
 * motivo de corte sin mezclar con las interrupciones.
 *
 * @format
 */

let mockJinjaOk = true;
let mockPrompt = 'ok';
let mockResult: Record<string, unknown> = {};
let mockTokens: Array<Record<string, unknown>> = [];
const mockParams: any[] = [];
let mockGate: Promise<void> | null = null;

const mockContext = {
  gpu: true,
  isJinjaSupported: () => mockJinjaOk,
  getFormattedChat: jest.fn(async () => {
    if (!mockJinjaOk) {
      throw new Error('template not supported');
    }
    return {prompt: mockPrompt};
  }),
  completion: jest.fn(async (params: any, onToken: (d: any) => void) => {
    mockParams.push(params);
    for (const t of mockTokens) {
      onToken(t);
    }
    if (mockGate) {
      await mockGate;
    }
    return {
      text: '',
      content: '',
      interrupted: false,
      tokens_predicted: 3,
      tokens_evaluated: 7,
      timings: {predicted_per_second: 12, predicted_per_token_ms: 80, prompt_ms: 5},
      ...mockResult,
    };
  }),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
  loadSession: jest.fn(async () => ({tokens_loaded: 7, prompt: ''})),
  saveSession: jest.fn(async () => 7),
  initMultimodal: jest.fn(async () => {
    if (mockVisionFails) {
      throw new Error('wrong projector');
    }
    mockVisionOn = true;
    return true;
  }),
  isMultimodalEnabled: jest.fn(async () => mockVisionOn),
  releaseMultimodal: jest.fn(async () => {
    mockVisionOn = false;
  }),
};
let mockVisionOn = false;
let mockVisionFails = false;

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (params: any, onProgress?: (n: number) => void) => {
    if (params.n_batch !== 256 && mockOomOnPrimary) {
      throw new Error('failed to allocate memory');
    }
    onProgress?.(49.6);
    return mockContext;
  }),
}));

let mockOomOnPrimary = false;

import {initLlama} from 'llama.rn';
import type {ChatDelta, ChatRequest} from '../src/lib/chat/types';
import {AUTO_CTX, loadLocalEngine, preparedPrefix} from '../src/lib/engines/gguf';
import {forgetPreparedChat, forgetPreparedModel} from '../src/lib/engines/prepared';
import {fs} from '../src/lib/models/files';

const GiB = 1024 ** 3;

const load = (onProgress: (n: number) => void = () => {}) =>
  loadLocalEngine('/m.gguf', {lowMemory: false, contextTokens: null}, onProgress);

const base: ChatRequest = {
  messages: [
    {role: 'system', content: 'sé breve'},
    {role: 'user', content: 'hola'},
  ],
  temperature: 0.4,
};

beforeEach(() => {
  mockJinjaOk = true;
  mockPrompt = 'ok';
  mockResult = {};
  mockTokens = [];
  mockParams.length = 0;
  mockGate = null;
  mockOomOnPrimary = false;
  jest.clearAllMocks();
});

describe('carga', () => {
  it('redondea el progreso y expone gpu, jinja y la ventana efectiva', async () => {
    const progress: number[] = [];
    const engine = await load(n => progress.push(n));
    expect(progress).toEqual([50]);
    expect(engine.kind).toBe('local');
    expect(engine.gpu).toBe(true);
    expect(engine.usingJinja).toBe(true);
    expect(engine.contextTokens).toBe(AUTO_CTX);
  });

  it('los .gguf van siempre en CPU, también la primaria', async () => {
    // Con libOpenCL.so declarada para LiteRT, llama.rn usaba la GPU, y su
    // OpenCL solo rinde con Q4_0 y Q6_K: un Q4_K_M bajaba a 0,3 tok/s.
    (initLlama as jest.Mock).mockClear();
    mockOomOnPrimary = true;
    await load();
    mockOomOnPrimary = false;
    const calls = (initLlama as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls.map(c => c[0].n_gpu_layers)).toEqual([0, 0]);
    // Sin la GPU como dispositivo: si no, recibe igual el prompt.
    expect(calls.map(c => c[0].no_gpu_devices)).toEqual([true, true]);
    // Y con la lista explícita: sin ella, llama.rn ignora no_gpu_devices.
    expect(calls.map(c => c[0].devices)).toEqual([['CPU'], ['CPU']]);
  });

  it('sin memoria para el primario, la ventana efectiva es la de reserva', async () => {
    mockOomOnPrimary = true;
    const engine = await load();
    expect(initLlama).toHaveBeenCalledTimes(2);
    expect(engine.contextTokens).toBe(2048);
  });

  it('con holgura deja reordenar los pesos y usa el micro-lote grande', async () => {
    await loadLocalEngine(
      '/m.gguf',
      {
        lowMemory: false,
        contextTokens: null,
        modelBytes: 2.6 * GiB,
        availBytes: 8 * GiB,
      },
      () => {},
    );
    const params = (initLlama as jest.Mock).mock.calls[0][0];
    expect(params.no_extra_bufts).toBe(false);
    expect(params.n_ubatch).toBe(512);
  });

  it('si la copia reordenada no cabe, carga sin repack y con lote chico', async () => {
    // El caso medido: Q4_K_M de 2,6 GB con 3,8 GB libres en un equipo de 8 GB.
    await loadLocalEngine(
      '/m.gguf',
      {
        lowMemory: true,
        contextTokens: null,
        modelBytes: 2.6 * GiB,
        availBytes: 3.8 * GiB,
      },
      () => {},
    );
    const params = (initLlama as jest.Mock).mock.calls[0][0];
    expect(params.no_extra_bufts).toBe(true);
    expect(params.n_ubatch).toBe(128);
    expect(params.n_ubatch).toBeLessThanOrEqual(params.n_batch);
  });

  it('sin saber la memoria libre, el modo que no duplica los pesos', async () => {
    await load();
    const params = (initLlama as jest.Mock).mock.calls[0][0];
    expect(params.no_extra_bufts).toBe(true);
    expect(params.n_ubatch).toBe(128);
  });

  it('la ventana automática baja hasta que el modelo cabe', async () => {
    const at = async (availBytes: number) => {
      (initLlama as jest.Mock).mockClear();
      const engine = await loadLocalEngine(
        '/m.gguf',
        {lowMemory: false, contextTokens: null, modelBytes: 2.6 * GiB, availBytes},
        () => {},
      );
      return {nCtx: (initLlama as jest.Mock).mock.calls[0][0].n_ctx, engine};
    };
    expect((await at(4 * GiB)).nCtx).toBe(8192);
    expect((await at(3.3 * GiB)).nCtx).toBe(4096);
    expect((await at(3.15 * GiB)).nCtx).toBe(2048);

    // Ni con la mínima: se carga con la mínima y el motor lo dice.
    const tight = await at(2 * GiB);
    expect(tight.nCtx).toBe(2048);
    expect(tight.engine.memory.fits).toBe(false);
    expect(tight.engine.memory.needBytes).toBeGreaterThan(2 * GiB);
    expect(tight.engine.memory.availBytes).toBe(2 * GiB);
  });

  it('un MoE que no cabe entero carga sin repack y sin la ventana mínima', async () => {
    const experts = {total: 10.14 * GiB, perToken: 0.32 * GiB};
    const at = async (modelBytes: number, availBytes: number) => {
      (initLlama as jest.Mock).mockClear();
      const engine = await loadLocalEngine(
        '/m.gguf',
        {lowMemory: false, contextTokens: null, modelBytes, availBytes, experts},
        () => {},
      );
      return {params: (initLlama as jest.Mock).mock.calls[0][0], memory: engine.memory};
    };
    const big = await at(11.23 * GiB, 6 * GiB);
    expect(big.params).toMatchObject({n_ctx: 8192, no_extra_bufts: true, lazy_experts: true, n_ubatch: 512});
    expect(big.memory).toMatchObject({fits: true, fromStorage: true, releasableBytes: 0});

    // Sin memoria ni para la parte densa, la lectura por expertos sigue puesta.
    const short = await at(11.23 * GiB, 1.5 * GiB);
    expect(short.params).toMatchObject({lazy_experts: true, n_ubatch: 512});
    expect(short.memory.fits).toBe(false);

    // Entero cabe solo con la ventana mínima: mejor eso que leer del almacenamiento.
    const tight = await at(11.23 * GiB, 11.8 * GiB);
    expect(tight.params.n_ctx).toBe(2048);
    expect(tight.params.lazy_experts).toBe(false);
    expect(tight.memory.fromStorage).toBeUndefined();
  });

  it('la ventana elegida por el usuario no la baja la memoria', async () => {
    await loadLocalEngine(
      '/m.gguf',
      {lowMemory: true, contextTokens: 16384, modelBytes: 2.6 * GiB, availBytes: 3 * GiB},
      () => {},
    );
    expect((initLlama as jest.Mock).mock.calls[0][0].n_ctx).toBe(16384);
  });

  it('la reserva nunca reordena los pesos', async () => {
    mockOomOnPrimary = true;
    await loadLocalEngine(
      '/m.gguf',
      {
        lowMemory: false,
        contextTokens: null,
        modelBytes: 1 * GiB,
        availBytes: 16 * GiB,
      },
      () => {},
    );
    const fallback = (initLlama as jest.Mock).mock.calls[1][0];
    expect(fallback.no_extra_bufts).toBe(true);
    expect(fallback.n_ubatch).toBe(128);
  });

  it('una plantilla que no valida deja el motor en la ruta heredada', async () => {
    mockJinjaOk = false;
    const engine = await load();
    expect(engine.usingJinja).toBe(false);
  });
});

describe('petición', () => {
  it('sin herramientas, los params no llevan ninguna clave de tools', async () => {
    const engine = await load();
    await engine.complete(base, () => {});
    const params = mockParams[0];
    expect(params.jinja).toBe(true);
    expect(params.temperature).toBe(0.4);
    expect(params.enable_thinking).toBe(false);
    expect('tools' in params).toBe(false);
    expect('tool_choice' in params).toBe(false);
    expect('parallel_tool_calls' in params).toBe(false);
  });

  it('sin razonamiento, el historial conserva el bloque vacío; con él, no', async () => {
    const engine = await load();
    await engine.complete(base, () => {});
    await engine.complete({...base, enableThinking: true}, () => {});
    expect(mockParams[0].chat_template_kwargs).toEqual({preserve_reasoning: true});
    expect('chat_template_kwargs' in mockParams[1]).toBe(false);
  });

  it('con jinja, las herramientas viajan a la plantilla', async () => {
    const engine = await load();
    const tools = [
      {
        type: 'function' as const,
        function: {name: 'hora', parameters: {type: 'object', properties: {}}},
      },
    ];
    await engine.complete(
      {
        ...base,
        tools,
        tool_choice: {type: 'function', function: {name: 'hora'}},
        parallel_tool_calls: false,
      },
      () => {},
    );
    const params = mockParams[0];
    expect(params.tools).toEqual(tools);
    // llama.rn espera una cadena: la de un objeto va serializada.
    expect(JSON.parse(params.tool_choice)).toEqual({
      type: 'function',
      function: {name: 'hora'},
    });
    expect(params.parallel_tool_calls).toBe(false);
  });

  it('sin jinja no hay plantilla que las entienda y no se mandan', async () => {
    mockJinjaOk = false;
    const engine = await load();
    await engine.complete({...base, tools: [], tool_choice: 'auto'}, () => {});
    const params = mockParams[0];
    expect(params.jinja).toBeUndefined();
    expect(params.tools).toBeUndefined();
    expect(params.stop).toContain('<|im_end|>');
  });

  it('un turno de solo llamadas, con contenido nulo, llega como cadena vacía', async () => {
    const engine = await load();
    const call = {
      id: 'c1',
      type: 'function' as const,
      function: {name: 'hora', arguments: '{}'},
    };
    await engine.complete(
      {
        ...base,
        messages: [
          ...base.messages,
          {role: 'assistant', content: null, tool_calls: [call]},
          {role: 'tool', content: '12:00', tool_call_id: 'c1'},
        ],
      },
      () => {},
    );
    const sent = mockParams[0].messages;
    expect(sent[2]).toEqual({role: 'assistant', content: '', tool_calls: [call]});
    expect(sent[3]).toEqual({role: 'tool', content: '12:00', tool_call_id: 'c1'});
    // Los que ya encajan pasan sin copiarse.
    expect(sent[0]).toBe(base.messages[0]);
  });
});

describe('resultado', () => {
  it('entrega el contenido como delta y el razonamiento acumulado', async () => {
    const engine = await load();
    mockTokens = [
      {token: 'a', reasoning_content: 'pienso'},
      {token: 'b', content: 'Ho'},
      {token: 'c', content: 'Hola'},
    ];
    mockResult = {content: 'Hola.', reasoning_content: 'pienso'};
    const deltas: ChatDelta[] = [];
    const result = await engine.complete(base, d => deltas.push(d));
    expect(deltas).toEqual([
      {reasoningSoFar: 'pienso'},
      {content: 'Ho'},
      {content: 'la'},
      // Red de seguridad del cierre: lo que el parseo parcial no llegó a dar.
      {content: '.'},
    ]);
    expect(result.content).toBe('Hola.');
    expect(result.reasoning).toBe('pienso');
  });

  it('no muestra el <think></think> vacío que Qwen escribe sin razonamiento', async () => {
    const engine = await load();
    const steps = ['<', '<thi', '<think>', '<think>\n\n', '<think>\n\n</th', '<think>\n\n</think>\n\nEl', '<think>\n\n</think>\n\nEl dólar'];
    mockTokens = steps.map(content => ({token: 'x', content}));
    mockResult = {content: '<think>\n\n</think>\n\nEl dólar.'};
    const deltas: ChatDelta[] = [];
    const result = await engine.complete(base, d => deltas.push(d));
    expect(deltas).toEqual([{content: 'El'}, {content: ' dólar'}, {content: '.'}]);
    expect(result.content).toBe('El dólar.');
  });

  it('un texto que empieza con < no se retiene', async () => {
    const engine = await load();
    mockTokens = [{token: '<', content: '<'}, {token: 'b', content: '<b>'}];
    mockResult = {content: '<b>hola</b>'};
    const deltas: ChatDelta[] = [];
    await engine.complete(base, d => deltas.push(d));
    expect(deltas.map(d => d.content).join('')).toBe('<b>hola</b>');
  });

  it('traduce las llamadas a herramientas y da un id a las que no lo traen', async () => {
    const engine = await load();
    mockResult = {
      tool_calls: [
        {type: 'function', id: 'x', function: {name: 'a', arguments: '{"n":1}'}},
        {type: 'function', function: {name: 'b', arguments: '{}'}},
      ],
    };
    const result = await engine.complete(base, () => {});
    expect(result.toolCalls).toEqual([
      {id: 'x', type: 'function', function: {name: 'a', arguments: '{"n":1}'}},
      {id: 'call_1', type: 'function', function: {name: 'b', arguments: '{}'}},
    ]);
  });

  it('separa la interrupción del motivo natural de corte', async () => {
    const engine = await load();
    mockResult = {interrupted: true, context_full: true};
    const result = await engine.complete(base, () => {});
    expect(result.interrupted).toBe(true);
    expect(result.stopReason).toBe('contextFull');
    expect(result.contextTokens).toBe(7);
    expect(result.timing).toEqual({
      tokensPerSecond: 12,
      msPerToken: 80,
      promptMs: 5,
      tokensPredicted: 3,
    });
  });
});

describe('ciclo de vida', () => {
  it('whenIdle espera a la completion en vuelo y no a nada más', async () => {
    const engine = await load();
    await expect(engine.whenIdle()).resolves.toBeUndefined();

    let open = () => {};
    mockGate = new Promise<void>(resolve => {
      open = resolve;
    });
    const turn = engine.complete(base, () => {});
    let idle = false;
    const waiting = engine.whenIdle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    expect(idle).toBe(false);

    open();
    await turn;
    await waiting;
    expect(idle).toBe(true);
  });

  it('whenIdle se resuelve también si la completion falla', async () => {
    const engine = await load();
    mockContext.completion.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    await expect(engine.complete(base, () => {})).rejects.toThrow('boom');
    await expect(engine.whenIdle()).resolves.toBeUndefined();
  });

  it('stop y release van al contexto nativo', async () => {
    const engine = await load();
    await engine.stop();
    await engine.release();
    expect(mockContext.stopCompletion).toHaveBeenCalledTimes(1);
    expect(mockContext.release).toHaveBeenCalledTimes(1);
  });

  it('stop es una promesa aunque llama.rn devuelva undefined', async () => {
    // Así es la función JSI de llama.rn 0.12.5: el `.catch` del que pide una
    // búsqueda lanzaba y cerraba la app.
    mockContext.stopCompletion.mockImplementationOnce((() => undefined) as any);
    const engine = await load();
    const stopped = engine.stop();
    expect(stopped).toBeInstanceOf(Promise);
    await expect(stopped.catch(() => {})).resolves.toBeUndefined();
  });
});

describe('lector de imágenes (mmproj)', () => {
  const PHOTO = '/data/images/1.jpg';
  const withPhoto: ChatRequest = {
    messages: [
      {role: 'system', content: 'sé breve'},
      {role: 'user', content: '¿qué es?', images: [PHOTO]},
    ],
    temperature: 0.4,
  };

  beforeEach(() => {
    mockVisionOn = false;
    mockVisionFails = false;
    mockParams.length = 0;
    mockContext.initMultimodal.mockClear();
  });

  const loadWith = (mmprojPath: string | null) =>
    loadLocalEngine('/m.gguf', {lowMemory: false, contextTokens: null, mmprojPath}, () => {});

  it('carga el mmproj tras el modelo y manda la imagen antes del texto', async () => {
    const engine = await loadWith('/mmproj/x.gguf');
    expect(mockContext.initMultimodal).toHaveBeenCalledWith(
      expect.objectContaining({path: '/mmproj/x.gguf', use_gpu: false}),
    );
    expect(engine.acceptsImages).toBe(true);
    await engine.complete(withPhoto, () => {});
    expect(mockParams[0].messages[1]).toEqual({
      role: 'user',
      content: [
        {type: 'image_url', image_url: {url: PHOTO}},
        {type: 'text', text: '¿qué es?'},
      ],
    });
  });

  it('si el mmproj falla, el modelo queda para texto y dice por qué', async () => {
    mockVisionFails = true;
    const engine = await loadWith('/mmproj/otro.gguf');
    expect(engine.acceptsImages).toBe(false);
    expect(engine.visionError).toBe('wrong projector');
    await engine.complete(withPhoto, () => {});
    expect(mockParams[0].messages[1]).toEqual({role: 'user', content: '¿qué es?'});
  });

  it('sin mmproj no lo intenta; se puede agregar y quitar sin recargar', async () => {
    const engine = await loadWith(null);
    expect(mockContext.initMultimodal).not.toHaveBeenCalled();
    expect(engine.acceptsImages).toBe(false);
    expect(await engine.setVision('/mmproj/x.gguf')).toBe(true);
    expect(engine.acceptsImages).toBe(true);
    await engine.setVision(null);
    expect(engine.acceptsImages).toBe(false);
    expect(mockContext.releaseMultimodal).toHaveBeenCalled();
  });
});

describe('instrucciones leídas de antemano', () => {
  const PREFIX = '<|im_start|>system\nsé breve<|im_end|>\n';
  const chatml = `${PREFIX}<|im_start|>user\nLOCALMIND-MENSAJE<|im_end|>\n<|im_start|>assistant\n`;

  const onlySystem = {...base, messages: base.messages.slice(0, 1)};

  it('corta antes del turno del usuario, y solo si la plantilla lo permite', () => {
    expect(preparedPrefix(chatml, 'sé breve\n')).toBe(PREFIX);
    // Gemma 3 mete las instrucciones dentro del turno del usuario.
    expect(
      preparedPrefix('<bos><start_of_turn>user\nsé breve\n\nLOCALMIND-MENSAJE', 'sé breve'),
    ).toBeNull();
    expect(preparedPrefix('ok', 'sé breve')).toBeNull();
  });

  it('sin archivo las lee y las guarda con otro nombre hasta que está completo', async () => {
    mockPrompt = chatml;
    const engine = await load();
    await engine.prepare(onlySystem);
    expect(mockParams).toEqual([{prompt: PREFIX, n_predict: 0}]);
    const [[partial, options]] = mockContext.saveSession.mock.calls as any[];
    expect(options).toEqual({tokenSize: 7});
    expect(fs.mv).toHaveBeenCalledWith(partial, partial.replace(/\.tmp$/, ''));
  });

  it('con archivo las recupera sin leer; si falla, las lee', async () => {
    mockPrompt = chatml;
    (fs.exists as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    const engine = await load();
    await engine.prepare(onlySystem);
    expect(mockContext.completion).not.toHaveBeenCalled();
    mockContext.loadSession.mockRejectedValueOnce(new Error('roto'));
    await engine.prepare(onlySystem);
    expect(mockContext.completion).toHaveBeenCalledTimes(1);
  });

  it('cada modelo tiene su archivo: guardar uno, o borrar el modelo, no toca los demás', async () => {
    mockPrompt = chatml;
    const dirs: string[] = [];
    for (const path of ['/m/a.gguf', '/m/b.gguf']) {
      const engine = await loadLocalEngine(path, {lowMemory: false, contextTokens: null}, () => {});
      await engine.prepare(onlySystem);
      const [file] = mockContext.saveSession.mock.calls.at(-1) as any[];
      dirs.push(file.slice(0, file.lastIndexOf('/')));
    }
    expect(dirs[0]).not.toBe(dirs[1]);
    expect((fs.unlink as jest.Mock).mock.calls.flat()).toEqual(dirs);
    (fs.unlink as jest.Mock).mockClear();
    await forgetPreparedModel('/m/a.gguf');
    expect((fs.unlink as jest.Mock).mock.calls.flat()).toEqual([
      expect.stringMatching(/\/prepared\/chat$/),
      dirs[0],
    ]);
  });

  it('con parte fija guarda solo hasta ahí, y lee el resto', async () => {
    mockPrompt = chatml;
    const engine = await load();
    await engine.prepare({...onlySystem, fixedSystem: 3});
    expect(mockParams).toEqual([
      {prompt: '<|im_start|>system\nsé ', n_predict: 0},
      {prompt: PREFIX, n_predict: 0},
    ]);
    expect(mockContext.saveSession).toHaveBeenCalledTimes(1);
  });

  const talk = {...base, messages: [...base.messages, {role: 'assistant' as const, content: 'qué tal'}]};

  it('una conversación se lee entera y se guarda aparte de las instrucciones', async () => {
    mockPrompt = chatml;
    const engine = await load();
    await engine.prepare(talk);
    expect(mockContext.getFormattedChat).toHaveBeenLastCalledWith(
      [...base.messages, {role: 'assistant', content: 'qué tal'}, {role: 'user', content: 'LOCALMIND-MENSAJE'}],
      null,
      expect.anything(),
    );
    expect(mockParams).toEqual([{prompt: PREFIX, n_predict: 0}]);
    expect(mockContext.saveSession).toHaveBeenCalledTimes(1);
    expect((mockContext.saveSession.mock.calls as any[])[0][0]).toContain('/prepared/chat/');
    expect(fs.unlink).not.toHaveBeenCalledWith(expect.stringMatching(/prepared$/));
  });

  it('al abrir un chat lo recupera sin leerlo; si no está guardado, van las instrucciones', async () => {
    mockPrompt = chatml;
    const engine = await load();
    (fs.exists as jest.Mock).mockResolvedValueOnce(true);
    await engine.prepare(talk, true);
    expect((mockContext.loadSession.mock.calls as any[])[0][0]).toContain('/prepared/chat/');
    expect(mockContext.getFormattedChat).toHaveBeenCalledTimes(2); // la sonda y el chat

    (fs.exists as jest.Mock).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await engine.prepare(talk, true);
    expect((mockContext.loadSession.mock.calls as any[])[1][0]).not.toContain('/chat/');
    expect(mockContext.completion).not.toHaveBeenCalled();
  });

  it('un chat sin guardar se lee si sigue abierto, y abrir otro lo detiene', async () => {
    mockPrompt = chatml;
    const engine = await load();
    jest.useFakeTimers();
    try {
      await engine.prepare(talk, true); // lee las instrucciones
      await jest.advanceTimersByTimeAsync(1000);
      await engine.prepare(talk, true); // otro chat: vuelve a contar
      await jest.advanceTimersByTimeAsync(2500);
      expect(mockContext.saveSession.mock.calls.flat().join()).not.toContain('/chat/');
      let open = () => {};
      mockGate = new Promise<void>(resolve => {
        open = resolve;
      });
      await jest.advanceTimersByTimeAsync(600);
      expect(mockContext.stopCompletion).not.toHaveBeenCalled();
      // Detener un mensaje en ese mismo chat vuelve a prepararlo: no lo corta.
      engine.prepare(talk);
      expect(mockContext.stopCompletion).not.toHaveBeenCalled();
      const next = engine.prepare({...talk, chat: 'otro'}, true);
      expect(mockContext.stopCompletion).toHaveBeenCalledTimes(1);
      mockResult = {interrupted: true};
      open();
      mockGate = null;
      await next;
      expect(mockContext.saveSession.mock.calls.flat().join()).not.toContain('/chat/');
      await engine.release();
    } finally {
      jest.useRealTimers();
    }
  });

  it('guarda las últimas conversaciones, y borrar un chat no toca las demás', async () => {
    mockPrompt = chatml;
    const engine = await load();
    const dirOf = async (chat: string) => {
      await engine.prepare({...talk, chat});
      const [file] = mockContext.saveSession.mock.calls.at(-1) as any[];
      return file.slice(0, file.lastIndexOf('/'));
    };
    const a = await dirOf('a');
    expect(await dirOf('b')).not.toBe(a);
    const saved = Array.from({length: 7}, (_, i) => ({path: `/c/${i}`, lastModified: String(i)}));
    (fs.lstat as jest.Mock).mockResolvedValueOnce(saved);
    (fs.unlink as jest.Mock).mockClear();
    expect(await dirOf('a')).toBe(a);
    expect((fs.unlink as jest.Mock).mock.calls.flat()).toEqual([a, '/c/1', '/c/0']);
    (fs.unlink as jest.Mock).mockClear();
    await forgetPreparedChat('a');
    expect((fs.unlink as jest.Mock).mock.calls.flat()).toEqual([a]);
  });

  it('abrir otro chat corta también la lectura que sigue a una respuesta', async () => {
    mockPrompt = chatml;
    let open = () => {};
    mockGate = new Promise<void>(resolve => {
      open = resolve;
    });
    const engine = await load();
    const reading = engine.prepare({...talk, chat: 'a'});
    await new Promise(resolve => setImmediate(resolve));
    const next = engine.prepare({...talk, chat: 'b'}, true);
    expect(mockContext.stopCompletion).toHaveBeenCalledTimes(1);
    open();
    await Promise.all([reading, next]);
    await engine.release();
  });

  it('un chat borrado mientras se leía no queda guardado', async () => {
    mockPrompt = chatml;
    let open = () => {};
    mockGate = new Promise<void>(resolve => {
      open = resolve;
    });
    const engine = await load();
    const reading = engine.prepare(talk);
    await new Promise(resolve => setImmediate(resolve));
    await forgetPreparedChat('a');
    open();
    await reading;
    expect(mockContext.saveSession).not.toHaveBeenCalled();
  });

  it('un mensaje espera a la lectura, y parado entretanto no llega al modelo', async () => {
    mockPrompt = chatml;
    let open = () => {};
    mockGate = new Promise<void>(resolve => {
      open = resolve;
    });
    const engine = await load();
    engine.prepare(base);
    const reply = engine.complete(base, () => {});
    await new Promise(resolve => setImmediate(resolve));
    expect(mockContext.completion).toHaveBeenCalledTimes(1);
    await engine.stop();
    // No espera a que termine la lectura, ni la corta.
    expect((await reply).interrupted).toBe(true);
    expect(mockContext.stopCompletion).not.toHaveBeenCalled();
    expect(mockContext.completion).toHaveBeenCalledTimes(1);
    open();
    await engine.complete(base, () => {});
    expect(mockContext.completion).toHaveBeenCalledTimes(2);
  });
});
