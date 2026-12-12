/**
 * Una carga que cierra la app.
 *
 * Si el sistema mata el proceso por memoria mientras llama.rn inicializa, o
 * el backend nativo aborta, no llega ningún error a JS y el intento de
 * reserva nunca corre. Al volver a abrir, el arranque restaura el mismo
 * modelo y la app se vuelve a cerrar. Aquí se prueba que la carga deja una
 * marca, que el siguiente intento va directo al modo reducido y que, si
 * también ese cierra la app, el arranque deja de reintentarlo solo.
 *
 * Un "cierre" se simula con una carga que nunca termina seguida de un
 * desmontaje: lo que queda en el almacén es lo mismo que dejaría el proceso
 * muerto.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { NativeModules } from 'react-native';

const mockCtl: { hang: boolean } = { hang: false };

const mockContext = {
  gpu: true,
  isJinjaSupported: () => true,
  getFormattedChat: jest.fn(async () => ({ prompt: 'ok' })),
  completion: jest.fn(async () => ({ text: '', content: '' })),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (params: any) => {
    if (mockCtl.hang) {
      // El proceso "muere" aquí: la promesa no se resuelve nunca.
      await new Promise(() => {});
    }
    return { ...mockContext, gpu: params.n_gpu_layers > 0 };
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import { initLlama } from 'llama.rn';
import Conversation from '../src/screens/Conversation';
import { useLlamaModel, type UseLlamaModel } from '../src/hooks/useLlamaModel';
import {
  beginModelLoad,
  endModelLoad,
  loadPendingLoad,
  resetAll,
  saveBackendChoice,
  saveModelRef,
} from '../src/lib/storage';
import { pick } from '@react-native-documents/picker';

const initMock = initLlama as jest.Mock;
let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  llm = hook;
  return (
    <Conversation llm={hook} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />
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

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

/** Elige el modelo; con `hang` la carga queda colgada como en un cierre. */
async function pickModel() {
  await ReactTestRenderer.act(async () => {
    // Con la carga colgada no se espera: el "proceso" muere a medias.
    llm.pickAndLoadModel().catch(() => {});
  });
}

const blobUtil = require('react-native-blob-util').default;
const MODEL = '/mock/documents/models/grande.gguf';

beforeEach(() => {
  resetAll();
  initMock.mockClear();
  mockCtl.hang = false;
  blobUtil.fs.exists.mockResolvedValue(false);
  (pick as jest.Mock).mockResolvedValue([
    { uri: 'content://modelo', name: 'modelo.gguf', size: 1024 },
  ]);
});

afterEach(() => {
  blobUtil.fs.exists.mockResolvedValue(false);
});

describe('marca de carga', () => {
  it('cuenta los cierres del mismo archivo y se borra al terminar', () => {
    expect(beginModelLoad('/m/a.gguf')).toBe(0);
    // Sin endModelLoad: la carga anterior cerró la app.
    expect(beginModelLoad('/m/a.gguf')).toBe(1);
    expect(beginModelLoad('/m/a.gguf')).toBe(2);
    endModelLoad();
    expect(loadPendingLoad()).toBeNull();
  });

  it('una marca de otro archivo no cuenta', () => {
    beginModelLoad('/m/a.gguf');
    expect(beginModelLoad('/m/b.gguf')).toBe(0);
  });
});

describe('carga que cierra la app', () => {
  it('una carga normal no deja marca', async () => {
    const tree = await mount();
    await pickModel();
    expect(llm.status).toBe('ready');
    expect(loadPendingLoad()).toBeNull();
    // La primaria: lote grande, y en CPU como todas (ver getInitParams).
    expect(initMock.mock.calls[0][0].n_batch).toBeGreaterThan(256);
    expect(initMock.mock.calls[0][0].n_gpu_layers).toBe(0);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('tras un cierre, elegir otra vez el modelo lo carga en modo reducido', async () => {
    mockCtl.hang = true;
    const first = await mount();
    await pickModel();
    expect(loadPendingLoad()?.crashes).toBe(0);
    await ReactTestRenderer.act(() => first.unmount());

    // Se vuelve a abrir la app y se elige el mismo modelo.
    mockCtl.hang = false;
    initMock.mockClear();
    const second = await mount();
    await pickModel();

    expect(llm.status).toBe('ready');
    const params = initMock.mock.calls[0][0];
    expect(params.n_batch).toBe(256);
    expect(params.n_ctx).toBeLessThan(4096);
    expect(llm.reducedLoad).toBe(true);
    expect(textOf(second)).toContain('modo reducido');
    // Cargó: la marca ya no hace falta.
    expect(loadPendingLoad()).toBeNull();

    await ReactTestRenderer.act(() => second.unmount());
  });

  it('el arranque restaura en modo reducido un modelo que cerró la app', async () => {
    saveModelRef({ path: MODEL, name: 'grande.gguf', sizeBytes: 1 });
    beginModelLoad(MODEL); // Esa carga nunca terminó.
    blobUtil.fs.exists.mockResolvedValue(true);

    const tree = await mount();

    expect(llm.status).toBe('ready');
    expect(initMock.mock.calls[0][0].n_batch).toBe(256);
    expect(textOf(tree)).toContain('modo reducido');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si también el modo reducido cerró la app, el arranque no reintenta', async () => {
    saveModelRef({ path: MODEL, name: 'grande.gguf', sizeBytes: 1 });
    beginModelLoad(MODEL);
    beginModelLoad(MODEL); // También el intento reducido quedó a medias.
    blobUtil.fs.exists.mockResolvedValue(true);

    const tree = await mount();

    expect(initMock).not.toHaveBeenCalled();
    expect(llm.status).toBe('error');
    expect(textOf(tree)).toContain('cerró la app al cargarse');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('un .litertlm grande al arrancar', () => {
  const GiB = 1024 ** 3;
  const E4B = '/mock/documents/models/gemma-4-E4B-it.litertlm';
  const litert = NativeModules.LocalMindLiteRt as {load: jest.Mock};
  const memory = NativeModules.LocalMindMemory as {read: jest.Mock};

  beforeEach(() => {
    litert.load.mockClear();
    saveModelRef({ path: E4B, name: 'gemma-4-E4B-it.litertlm', sizeBytes: 1 });
    blobUtil.fs.exists.mockResolvedValue(true);
    blobUtil.fs.stat.mockResolvedValue({ size: 3.65 * GiB });
    // El POCO F6: 7,12 GB.
    memory.read.mockResolvedValue({
      availBytes: 4 * GiB,
      totalBytes: 7.12 * GiB,
      thresholdBytes: 221 * 1024 ** 2,
      lowMemory: false,
    });
  });

  afterEach(() => {
    blobUtil.fs.stat.mockResolvedValue({ size: 0 });
    memory.read.mockResolvedValue({
      availBytes: 16 * GiB,
      totalBytes: 24 * GiB,
      thresholdBytes: 512 * 1024 ** 2,
      lowMemory: false,
    });
  });

  it('sin CPU ni GPU elegidas, no carga: pregunta', async () => {
    const tree = await mount();

    expect(litert.load).not.toHaveBeenCalled();
    expect(llm.status).toBe('idle');
    expect(textOf(tree)).toContain('sin reserva');

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({ testID: 'gpu-choice-cpu' }).props.onPress();
    });
    expect(litert.load.mock.calls[0][1].preferGpu).toBe(false);
    expect(llm.status).toBe('ready');
    expect(tree.root.findAllByProps({ testID: 'gpu-choice' })).toHaveLength(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it.each([
    ['cpu', false],
    ['gpu', true],
  ] as const)('con %s elegida, carga sola así', async (choice, preferGpu) => {
    saveBackendChoice(E4B, choice);
    const tree = await mount();

    expect(litert.load.mock.calls[0][1].preferGpu).toBe(preferGpu);
    expect(tree.root.findAllByProps({ testID: 'gpu-choice' })).toHaveLength(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
