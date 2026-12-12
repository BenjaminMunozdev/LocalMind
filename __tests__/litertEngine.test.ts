/**
 * Motor LiteRT-LM: el contrato de chat sobre el módulo nativo.
 */

import {DeviceEventEmitter, NativeModules} from 'react-native';
import type {ChatDelta, ChatMessage} from '../src/lib/chat/types';
import {
  isLiteRtModel,
  LITERT_AUTO_CTX,
  LITERT_AUTO_CTX_LOW,
  LITERT_DELTA_EVENT,
  loadLiteRtEngine,
} from '../src/lib/engines/litert';
import {estimateLiteRtNeedBytes} from '../src/lib/engines/loadPlan';

const native = NativeModules.LocalMindLiteRt;
const GiB = 1024 ** 3;

const SYSTEM: ChatMessage = {role: 'system', content: 'eres útil'};

function request(messages: ChatMessage[], temperature = 0.7) {
  return {messages: [SYSTEM, ...messages], temperature};
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('formato', () => {
  it('reconoce .litertlm sin importar mayúsculas', () => {
    expect(isLiteRtModel('/m/gemma-4-E2B-it.litertlm')).toBe(true);
    expect(isLiteRtModel('/m/GEMMA.LITERTLM')).toBe(true);
    expect(isLiteRtModel('/m/qwen.gguf')).toBe(false);
  });
});

describe('carga', () => {
  it('pide GPU y la ventana automática', async () => {
    const engine = await loadLiteRtEngine('/m/a.litertlm', {
      lowMemory: false,
      contextTokens: null,
    });
    expect(native.load).toHaveBeenCalledWith('/m/a.litertlm', {
      maxNumTokens: LITERT_AUTO_CTX,
      preferGpu: true,
      vision: true,
    });
    expect(engine.gpu).toBe(true);
    expect(engine.gpuError).toBeNull();
    expect(engine.runtime).toBe('litert');
    expect(engine.contextTokens).toBe(LITERT_AUTO_CTX);
  });

  it('con poca RAM, ventana más chica; la del usuario manda', async () => {
    await loadLiteRtEngine('/m/a.litertlm', {lowMemory: true, contextTokens: null});
    expect(native.load.mock.calls[0][1].maxNumTokens).toBe(LITERT_AUTO_CTX_LOW);
    await loadLiteRtEngine('/m/a.litertlm', {lowMemory: true, contextTokens: 8192});
    expect(native.load.mock.calls[1][1].maxNumTokens).toBe(8192);
  });

  it('va a CPU directo en modo seguro o si la GPU ya falló', async () => {
    await loadLiteRtEngine('/m/a.litertlm', {lowMemory: false, contextTokens: null, safe: true});
    await loadLiteRtEngine('/m/a.litertlm', {
      lowMemory: false,
      contextTokens: null,
      gpuFailed: true,
    });
    expect(native.load.mock.calls[0][1].preferGpu).toBe(false);
    expect(native.load.mock.calls[1][1].preferGpu).toBe(false);
  });

  it('expone el motivo si la GPU falló y cargó en CPU', async () => {
    native.load.mockResolvedValueOnce({backend: 'cpu', gpuError: 'sin OpenCL'});
    const engine = await loadLiteRtEngine('/m/a.litertlm', {
      lowMemory: false,
      contextTokens: null,
    });
    expect(engine.gpu).toBe(false);
    expect(engine.gpuError).toBe('sin OpenCL');
  });

  it('un .litertlm solo para GPU explica por qué no carga en CPU', async () => {
    const raw = new Error(
      'Failed to create engine: NOT_FOUND: tf_lite_prefill_decode not found in the model.',
    );
    native.load.mockRejectedValueOnce(raw);
    await expect(
      loadLiteRtEngine('/m/a-gpu.litertlm', {lowMemory: false, contextTokens: null, safe: true}),
    ).rejects.toThrow(/solo corre en GPU.*vuelve a cargarlo desde modelos/);
    native.load.mockRejectedValueOnce(raw);
    await expect(
      loadLiteRtEngine('/m/a-gpu.litertlm', {lowMemory: false, contextTokens: null}),
    ).rejects.toThrow(/solo corre en GPU, y la GPU falló/);
    native.load.mockRejectedValueOnce(new Error('otra cosa'));
    await expect(
      loadLiteRtEngine('/m/a.litertlm', {lowMemory: false, contextTokens: null}),
    ).rejects.toThrow('otra cosa');
  });

  it('estima la memoria con el tamaño del archivo', async () => {
    const modelBytes = 2.5 * GiB;
    const engine = await loadLiteRtEngine('/m/a.litertlm', {
      lowMemory: false,
      contextTokens: null,
      modelBytes,
      availBytes: 2 * GiB,
    });
    expect(engine.memory).toEqual({
      fits: false,
      needBytes: estimateLiteRtNeedBytes(modelBytes, LITERT_AUTO_CTX),
      availBytes: 2 * GiB,
      releasableBytes: modelBytes,
    });
  });
});

describe('completar', () => {
  async function load() {
    return loadLiteRtEngine('/m/a.litertlm', {lowMemory: false, contextTokens: null});
  }

  it('crea la conversación, manda el último mensaje y entrega deltas', async () => {
    const engine = await load();
    const deltas: ChatDelta[] = [];
    const result = await engine.complete(
      request([{role: 'user', content: 'hola'}]),
      d => deltas.push(d),
    );
    expect(native.reset).toHaveBeenCalledWith({
      systemPrompt: 'eres útil',
      history: [],
      temperature: 0.7,
      topK: 64,
      topP: 0.95,
    });
    expect(native.send).toHaveBeenCalledWith('hola', {enableThinking: false});
    expect(deltas).toEqual([{content: 'ho'}, {content: 'la'}]);
    expect(result).toMatchObject({
      content: 'hola',
      interrupted: false,
      stopReason: 'eos',
      contextTokens: 42,
      timing: {tokensPerSecond: 20, msPerToken: 50, promptMs: 120, tokensPredicted: 2},
    });
  });

  it('sigue la conversación sin rehacerla si el historial es prefijo', async () => {
    const engine = await load();
    const first: ChatMessage[] = [{role: 'user', content: 'hola'}];
    await engine.complete(request(first), () => {});
    await engine.complete(
      request([
        ...first,
        {role: 'assistant', content: 'hola'},
        {role: 'user', content: '¿qué tal?'},
      ]),
      () => {},
    );
    expect(native.reset).toHaveBeenCalledTimes(1);
    expect(native.send).toHaveBeenLastCalledWith('¿qué tal?', {enableThinking: false});
  });

  it('rehace la conversación si el historial cambió por debajo', async () => {
    const engine = await load();
    await engine.complete(request([{role: 'user', content: 'hola'}]), () => {});
    // El historial guardó otra cosa (por ejemplo, sin el [BUSCAR:…]).
    const history: ChatMessage[] = [
      {role: 'user', content: 'hola'},
      {role: 'assistant', content: 'otra cosa'},
      {role: 'user', content: 'sigue'},
    ];
    await engine.complete(request(history), () => {});
    expect(native.reset).toHaveBeenCalledTimes(2);
    expect(native.reset.mock.calls[1][0].history).toEqual([
      {role: 'user', content: 'hola'},
      {role: 'assistant', content: 'otra cosa'},
    ]);
  });

  it('rehace la conversación si cambia la temperatura', async () => {
    const engine = await load();
    const first: ChatMessage[] = [{role: 'user', content: 'hola'}];
    await engine.complete(request(first, 0.7), () => {});
    await engine.complete(
      request(
        [...first, {role: 'assistant', content: 'hola'}, {role: 'user', content: 'otra'}],
        0.2,
      ),
      () => {},
    );
    expect(native.reset).toHaveBeenCalledTimes(2);
    expect(native.reset.mock.calls[1][0].temperature).toBe(0.2);
  });

  it('tras una interrupción, rehace la conversación', async () => {
    const engine = await load();
    native.send.mockResolvedValueOnce({interrupted: true, chunks: 0});
    const first: ChatMessage[] = [{role: 'user', content: 'hola'}];
    const cut = await engine.complete(request(first), () => {});
    expect(cut.interrupted).toBe(true);
    await engine.complete(
      request([...first, {role: 'assistant', content: ''}, {role: 'user', content: 'otra'}]),
      () => {},
    );
    expect(native.reset).toHaveBeenCalledTimes(2);
  });

  it('separa el razonamiento y lo entrega acumulado', async () => {
    const engine = await load();
    native.send.mockImplementationOnce(async () => {
      DeviceEventEmitter.emit(LITERT_DELTA_EVENT, {thought: 'pien'});
      DeviceEventEmitter.emit(LITERT_DELTA_EVENT, {thought: 'so'});
      DeviceEventEmitter.emit(LITERT_DELTA_EVENT, {content: 'sí'});
      return {interrupted: false, chunks: 3};
    });
    const deltas: ChatDelta[] = [];
    const result = await engine.complete(
      {...request([{role: 'user', content: '¿?'}]), enableThinking: true},
      d => deltas.push(d),
    );
    expect(native.send).toHaveBeenCalledWith('¿?', {enableThinking: true});
    expect(deltas).toEqual([
      {reasoningSoFar: 'pien'},
      {reasoningSoFar: 'pienso'},
      {content: 'sí'},
    ]);
    expect(result.reasoning).toBe('pienso');
    expect(result.content).toBe('sí');
  });

  it('sin métricas del motor, mide con sus propios tiempos', async () => {
    const engine = await load();
    native.send.mockResolvedValueOnce({
      interrupted: false,
      chunks: 11,
      ttftMs: 300,
      decodeMs: 1000,
    });
    const result = await engine.complete(request([{role: 'user', content: 'hola'}]), () => {});
    expect(result.timing).toEqual({
      tokensPerSecond: 10,
      msPerToken: 100,
      promptMs: 300,
      tokensPredicted: 11,
    });
    // Sin cuenta del motor, la ocupación se estima por caracteres.
    expect(result.contextTokens).toBeGreaterThan(0);
  });

  it('la ventana llena no es un error: dice por qué paró', async () => {
    const engine = await load();
    native.send.mockImplementationOnce(async () => {
      DeviceEventEmitter.emit(LITERT_DELTA_EVENT, {content: 'a medias'});
      throw new Error('Input token ids are too long. Exceeding the maximum number of tokens');
    });
    const result = await engine.complete(request([{role: 'user', content: 'hola'}]), () => {});
    expect(result.stopReason).toBe('contextFull');
    expect(result.content).toBe('a medias');
  });

  it('otros errores se propagan y no quedan oyentes colgados', async () => {
    const engine = await load();
    native.send.mockRejectedValueOnce(new Error('se rompió'));
    const deltas: ChatDelta[] = [];
    await expect(
      engine.complete(request([{role: 'user', content: 'hola'}]), d => deltas.push(d)),
    ).rejects.toThrow('se rompió');
    DeviceEventEmitter.emit(LITERT_DELTA_EVENT, {content: 'tarde'});
    expect(deltas).toEqual([]);
  });

  it('whenIdle espera a la completion en vuelo; stop y release van al nativo', async () => {
    const engine = await load();
    let finish: (v: unknown) => void = () => {};
    native.send.mockImplementationOnce(
      () => new Promise(resolve => (finish = resolve)),
    );
    const turn = engine.complete(request([{role: 'user', content: 'hola'}]), () => {});
    let idle = false;
    const waiting = engine.whenIdle().then(() => (idle = true));
    await engine.stop();
    expect(native.stop).toHaveBeenCalled();
    await Promise.resolve();
    expect(idle).toBe(false);
    finish({interrupted: true, chunks: 0});
    await turn;
    await waiting;
    expect(idle).toBe(true);
    await engine.release();
    // Con su número de carga: si otra la reemplazó, el nativo no la cierra.
    expect(native.release).toHaveBeenCalledWith(7);
  });
});

describe('imágenes', () => {
  const PHOTO = '/data/images/1.jpg';
  const withPhoto: ChatMessage = {role: 'user', content: '¿qué es?', images: [PHOTO]};

  async function load(vision: boolean) {
    native.load.mockImplementationOnce(async (_path: string, options: any) => ({
      backend: 'gpu',
      maxNumTokens: options.maxNumTokens,
      engineId: 7,
      vision,
    }));
    return loadLiteRtEngine('/m/gemma-4-E2B-it.litertlm', {lowMemory: false, contextTokens: null});
  }

  it('con visión, manda la imagen con el mensaje', async () => {
    const engine = await load(true);
    expect(engine.acceptsImages).toBe(true);
    await engine.complete(request([withPhoto]), () => {});
    expect(native.send).toHaveBeenCalledWith('¿qué es?', {
      enableThinking: false,
      images: [PHOTO],
    });
  });

  it('una imagen de un turno anterior vuelve en el historial', async () => {
    const engine = await load(true);
    await engine.complete(
      request([withPhoto, {role: 'assistant', content: 'un gato'}, {role: 'user', content: '¿y el color?'}]),
      () => {},
    );
    expect(native.reset).toHaveBeenCalledWith(
      expect.objectContaining({
        history: [
          {role: 'user', content: '¿qué es?', images: [PHOTO]},
          {role: 'assistant', content: 'un gato'},
        ],
      }),
    );
  });

  it('sin visión, va solo el texto', async () => {
    const engine = await load(false);
    expect(engine.acceptsImages).toBe(false);
    await engine.complete(request([withPhoto]), () => {});
    expect(native.send).toHaveBeenCalledWith('¿qué es?', {enableThinking: false});
  });
});

describe('CPU o GPU por archivo', () => {
  const {
    liteRtChoosesCpu,
    rememberLiteRtGpu,
  } = require('../src/lib/engines/litert');
  const storage = require('../src/lib/storage');
  const PATH = '/m/gemma.litertlm';

  beforeEach(() => storage.resetAll());

  it('la elección del aviso se guarda y vale para las cargas automáticas', () => {
    expect(liteRtChoosesCpu(PATH, undefined)).toBe(false);
    expect(liteRtChoosesCpu(PATH, true)).toBe(true);
    expect(liteRtChoosesCpu(PATH, undefined)).toBe(true);
  });

  it('una GPU que falló manda la siguiente a CPU, y una carga en CPU lo olvida', () => {
    rememberLiteRtGpu(PATH, {gpu: false, gpuError: 'sin OpenCL'});
    expect(storage.hasGpuFailed(PATH)).toBe(true);
    rememberLiteRtGpu(PATH, {gpu: false, gpuError: null});
    expect(storage.hasGpuFailed(PATH)).toBe(false);
  });
});
