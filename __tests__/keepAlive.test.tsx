/**
 * Mantener vivo el proceso, y lo que se hace cuando no.
 *
 * Con el interruptor activo el servicio en primer plano sostiene el proceso y
 * el wake lock sostiene la CPU mientras se genera. Con el interruptor apagado
 * se hace lo contrario, que es lo que hace PocketPal: al salir se detiene la
 * generación y se suelta el contexto, y al volver se recarga.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {AppState, DeviceEventEmitter, NativeModules, TextInput} from 'react-native';

const mockCtl: {
  hold: Promise<void>;
  releaseHold: () => void;
  interrupted: boolean;
} = {
  hold: Promise.resolve(),
  releaseHold: () => {},
  interrupted: false,
};

const mockContext = {
  gpu: false,
  isJinjaSupported: () => true,
  getFormattedChat: jest.fn(async () => ({prompt: 'ok'})),
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    onToken({token: 'medio', content: 'medio'});
    await mockCtl.hold;
    return {
      text: 'medio',
      content: 'medio',
      interrupted: mockCtl.interrupted,
      stopped_eos: !mockCtl.interrupted,
      tokens_predicted: 1,
      tokens_evaluated: 2,
      timings: {
        predicted_per_second: 10,
        predicted_per_token_ms: 100,
        prompt_ms: 1,
      },
    };
  }),
  // Como en llama.rn: detener no rechaza, hace que la completion devuelva.
  stopCompletion: jest.fn(async () => {
    mockCtl.interrupted = true;
    mockCtl.releaseHold();
  }),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_p: any, onProgress?: (n: number) => void) => {
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import Conversation from '../src/screens/Conversation';
import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {loadModelRef, resetAll} from '../src/lib/storage';
import {pick} from '@react-native-documents/picker';
import {initLlama} from 'llama.rn';

const native = NativeModules.LocalMindKeepAlive;

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  llm = hook;
  return (
    <Conversation llm={hook} onOpenModels={() => {}} onOpenHistory={() => {}} />
  );
}

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  const walk = (node: any): string => {
    if (node == null) {
      return '';
    }
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(walk).join(' ');
    }
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

let appStateListeners: Array<(state: string) => void> = [];

async function toState(state: string) {
  await ReactTestRenderer.act(async () => {
    appStateListeners.forEach(listener => listener(state));
    // Soltar y recargar el contexto son asíncronos: se les da el turno.
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

async function loadModel() {
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
}

async function ask(tree: ReactTestRenderer.ReactTestRenderer, text: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(text);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
}

async function setKeepAlive(on: boolean) {
  await ReactTestRenderer.act(async () => {
    llm.updateSettings({keepAlive: on});
  });
}

beforeEach(() => {
  resetAll();
  mockCtl.interrupted = false;
  mockCtl.hold = new Promise<void>(resolve => {
    mockCtl.releaseHold = resolve;
  });
  appStateListeners = [];
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type: any, listener: any) => {
      appStateListeners.push(listener);
      return {remove: () => {}} as any;
    });
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://modelo', name: 'modelo.gguf', size: 1024},
  ]);
  mockContext.completion.mockClear();
  mockContext.stopCompletion.mockClear();
  mockContext.release.mockClear();
  native.start.mockClear();
  native.update.mockClear();
  native.stop.mockClear();
  native.stopWithNotice.mockClear();
  native.holdCpu.mockClear();
  native.releaseCpu.mockClear();
});

afterEach(() => {
  mockCtl.releaseHold();
  jest.restoreAllMocks();
});

describe('mantener vivo activado', () => {
  it('cargar un modelo levanta el servicio y decirlo en la notificación', async () => {
    const tree = await mount();
    await loadModel();

    expect(native.start).toHaveBeenCalledWith('modelo.gguf en memoria');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el servicio entra antes de mapear el modelo, no al terminar', async () => {
    const tree = await mount();
    await loadModel();

    const init = initLlama as jest.Mock;
    expect(native.start).toHaveBeenNthCalledWith(1, 'cargando modelo.gguf');
    // La carga es la fase de más memoria: el servicio tiene que estar antes.
    expect(native.start.mock.invocationCallOrder[0]).toBeLessThan(
      init.mock.invocationCallOrder[init.mock.invocationCallOrder.length - 1],
    );
    expect(native.start).toHaveBeenLastCalledWith('modelo.gguf en memoria');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si la carga falla, el servicio se para', async () => {
    const tree = await mount();
    (initLlama as jest.Mock).mockRejectedValueOnce(new Error('gguf inválido'));
    await loadModel();

    expect(native.start).toHaveBeenCalledWith('cargando modelo.gguf');
    expect(native.stop).toHaveBeenCalled();
    expect(llm.status).toBe('error');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sostiene la CPU mientras genera y la suelta al cerrar el turno', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, 'hola');

    expect(native.holdCpu).toHaveBeenCalled();
    expect(native.update).toHaveBeenCalledWith('generando respuesta');
    expect(native.releaseCpu).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      mockCtl.releaseHold();
      await mockCtl.hold;
    });

    expect(native.releaseCpu).toHaveBeenCalled();
    expect(native.update).toHaveBeenLastCalledWith('modelo.gguf en memoria');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('salir de la app no suelta nada: para eso está el servicio', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, 'hola');

    await toState('background');

    expect(mockContext.release).not.toHaveBeenCalled();
    expect(llm.status).toBe('generating');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('liberar el modelo para el servicio', async () => {
    const tree = await mount();
    await loadModel();
    await ReactTestRenderer.act(async () => {
      await llm.releaseModel();
    });

    expect(native.stop).toHaveBeenCalled();
    expect(llm.status).toBe('idle');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('poca memoria en segundo plano', () => {
  const MiB = 1024 ** 2;
  const reading = (availMb: number) => ({
    availBytes: availMb * MiB,
    totalBytes: 7 * 1024 * MiB,
    thresholdBytes: 221 * MiB,
    lowMemory: false,
  });

  const ticks = NativeModules.LocalMindMemory;

  /** Una lectura del reloj nativo, como llega en segundo plano. */
  async function tick(availMb: number) {
    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('LocalMindMemoryTick', reading(availMb));
    });
    // Soltar el modelo es asíncrono.
    for (let i = 0; i < 6; i++) {
      await ReactTestRenderer.act(async () => {
        await Promise.resolve();
      });
    }
  }

  beforeEach(() => {
    ticks.startTicks.mockClear();
    ticks.stopTicks.mockClear();
  });

  it('dos lecturas bajas seguidas cortan, guardan lo escrito y sueltan el modelo', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, 'hola');
    expect(ticks.startTicks).not.toHaveBeenCalled();
    await toState('background');
    // El reloj es nativo: en segundo plano los setInterval de JS se pausan.
    expect(ticks.startTicks).toHaveBeenCalledWith(3000);

    // Umbral: el doble del threshold del sistema, 442 MB.
    await tick(300);
    expect(mockContext.stopCompletion).not.toHaveBeenCalled();

    await tick(280);
    expect(mockContext.stopCompletion).toHaveBeenCalled();
    expect(mockContext.release).toHaveBeenCalled();
    expect(native.stopWithNotice).toHaveBeenCalledWith(
      expect.stringContaining('poca memoria'),
    );
    expect(native.stop).not.toHaveBeenCalled();
    expect(ticks.stopTicks).toHaveBeenCalled();
    const text = textOf(tree);
    expect(text).toContain('medio');
    expect(text).toContain('interrumpida por poca memoria');
    expect(text).toContain('respuesta interrumpida por poca memoria');

    // Al volver se recarga, como con «liberar al salir».
    const loads = (initLlama as jest.Mock).mock.calls.length;
    await toState('active');
    expect((initLlama as jest.Mock).mock.calls.length).toBe(loads + 1);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un pico pasajero no corta: hacen falta dos lecturas bajas seguidas', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, 'hola');
    await toState('background');

    await tick(300);
    await tick(900);
    await tick(300);
    expect(mockContext.stopCompletion).not.toHaveBeenCalled();
    expect(mockContext.release).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin generar no vigila: el modelo quieto no se suelta', async () => {
    const tree = await mount();
    await loadModel();
    await toState('background');
    await tick(200);
    await tick(200);
    expect(mockContext.release).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('mantener vivo desactivado', () => {
  it('apagar el interruptor para el servicio, y encenderlo lo levanta', async () => {
    const tree = await mount();
    await loadModel();

    await setKeepAlive(false);
    expect(native.stop).toHaveBeenCalled();

    native.start.mockClear();
    await setKeepAlive(true);
    expect(native.start).toHaveBeenCalledWith('modelo.gguf en memoria');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('salir detiene la generación y suelta el modelo, y volver lo recarga', async () => {
    const tree = await mount();
    await loadModel();
    await setKeepAlive(false);
    await ask(tree, 'por qué se come la memoria');

    await toState('background');

    // Soltado a propósito: contexto liberado y la razón dicha en el hilo.
    expect(mockContext.stopCompletion).toHaveBeenCalled();
    expect(mockContext.release).toHaveBeenCalled();
    expect(llm.status).toBe('idle');
    expect(textOf(tree)).toContain('el modelo se liberó al salir de la app');
    // La referencia sobrevive: un arranque en frío también lo recuperaría.
    expect(loadModelRef()).not.toBeNull();

    await toState('active');

    expect(llm.status).toBe('ready');
    // Y la conversación no se ha movido de sitio.
    expect(textOf(tree)).toContain('por qué se come la memoria');
    expect(textOf(tree)).toContain('medio');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin modelo cargado, salir y volver no inventa una recarga', async () => {
    const tree = await mount();
    await setKeepAlive(false);

    await toState('background');
    await toState('active');

    expect(llm.status).toBe('idle');
    expect(mockContext.release).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('vigilancia de memoria al volver', () => {
  it('volver a la app para el reloj nativo', async () => {
    const ticks = NativeModules.LocalMindMemory;
    ticks.stopTicks.mockClear();
    const tree = await mount();
    await loadModel();
    await ask(tree, 'hola');
    await toState('background');
    await toState('active');
    expect(ticks.stopTicks).toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
