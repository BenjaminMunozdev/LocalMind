/**
 * Un .litertlm entra por el mismo camino que un .gguf —el mismo picker, la
 * misma carpeta, la misma lista— y lo ejecuta LiteRT-LM en vez de llama.rn.
 *
 * @format
 */

import React, {useEffect} from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {NativeModules} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {pick} from '@react-native-documents/picker';

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async () => {
    throw new Error('llama.rn no debería cargar un .litertlm');
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import {initLlama} from 'llama.rn';
import {
  displayNameFromFileName,
  modelFileName,
  useLlamaModel,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';
import {hasGpuFailed, loadIndex, resetAll} from '../src/lib/storage';
import {loadedText, reducedLoadText} from '../src/lib/loadNotice';
import {LITERT_AUTO_CTX_LOW} from '../src/lib/engines/litert';

const native = NativeModules.LocalMindLiteRt;
const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;
const GiB = 1024 ** 3;

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  useEffect(() => {
    llm = hook;
  });
  llm = hook;
  return null;
}

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

async function pickModel() {
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
}

beforeEach(() => {
  resetAll();
  jest.clearAllMocks();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/9', name: 'gemma-4-E2B-it.litertlm', size: 2 * GiB},
  ]);
});

afterEach(() => {
  fs.stat.mockResolvedValue({size: 0});
  fs.ls.mockResolvedValue([]);
  fs.exists.mockResolvedValue(false);
});

describe('nombres en disco', () => {
  it('conserva la extensión .litertlm', () => {
    const name = modelFileName('gemma-4-E2B-it.litertlm', 2 * GiB, 'content://x');
    expect(name).toMatch(/^gemma-4-E2B-it\.[a-z0-9]+\.litertlm$/);
    expect(displayNameFromFileName(name)).toBe('gemma-4-E2B-it.litertlm');
  });
});

describe('carga', () => {
  it('el picker acepta .litertlm y lo carga LiteRT-LM en GPU', async () => {
    const tree = await mount();
    await pickModel();
    expect(llm.status).toBe('ready');
    expect(initLlama).not.toHaveBeenCalled();
    expect(native.load).toHaveBeenCalledTimes(1);
    const [path, options] = native.load.mock.calls[0];
    expect(path).toMatch(/^\/mock\/documents\/models\/.*\.litertlm$/);
    expect(options.preferGpu).toBe(true);
    expect(llm.localRuntime).toBe('litert');
    expect(llm.gpuEnabled).toBe(true);
    expect(llm.gpuError).toBeNull();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('rechaza otros formatos', async () => {
    (pick as jest.Mock).mockResolvedValue([
      {uri: 'content://downloads/1', name: 'modelo.bin', size: 10},
    ]);
    const tree = await mount();
    await pickModel();
    expect(llm.status).toBe('error');
    expect(llm.error).toMatch(/\.gguf ni \.litertlm/);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si la GPU falla lo dice, y la próxima carga va directo a CPU', async () => {
    native.load.mockResolvedValueOnce({backend: 'cpu', gpuError: 'sin libOpenCL.so'});
    const tree = await mount();
    await pickModel();
    expect(llm.gpuEnabled).toBe(false);
    expect(llm.gpuError).toBe('sin libOpenCL.so');
    const path = native.load.mock.calls[0][0];
    expect(hasGpuFailed(path)).toBe(true);

    await pickModel();
    expect(native.load.mock.calls[1][1].preferGpu).toBe(false);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('genera por el motor LiteRT', async () => {
    const tree = await mount();
    await pickModel();
    let reply = '';
    await ReactTestRenderer.act(async () => {
      reply = await llm.sendMessage('hola', () => {});
    });
    expect(reply).toBe('hola');
    expect(native.send).toHaveBeenCalledWith('hola', {enableThinking: false});
    expect(llm.lastStats).toMatchObject({tokensPerSecond: 20, origin: 'local'});
    // El mock de device-info es un equipo de menos de 8 GB.
    expect(llm.contextUsage).toEqual({used: 42, total: LITERT_AUTO_CTX_LOW});
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el historial guarda motor y acelerador con la conversación', async () => {
    const tree = await mount();
    await pickModel();
    await ReactTestRenderer.act(async () => {
      await llm.sendMessage('hola', () => {});
      llm.persistChat([{id: 'u1', kind: 'user', text: 'hola'}]);
    });
    expect(loadIndex().sessions[0]).toMatchObject({
      model: 'gemma-4-E2B-it.litertlm',
      engine: {runtime: 'litert', backend: 'gpu'},
    });
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('soltar el modelo suelta el motor nativo', async () => {
    const tree = await mount();
    await pickModel();
    await ReactTestRenderer.act(async () => {
      await llm.releaseModel();
    });
    expect(native.release).toHaveBeenCalled();
    expect(llm.localRuntime).toBeNull();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('lista y memoria', () => {
  it('lista los .litertlm junto a los .gguf, marcados', async () => {
    fs.exists.mockResolvedValue(true);
    fs.ls.mockResolvedValue(['gemma.1a.litertlm', 'otro.txt']);
    fs.stat.mockResolvedValue({size: 2 * GiB});
    const tree = await mount();
    const models = await llm.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      name: 'gemma.litertlm',
      runtime: 'litert',
      sizeBytes: 2 * GiB,
    });
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el aviso previo estima un .litertlm sin la copia reordenada', async () => {
    const tree = await mount();
    const memory = NativeModules.LocalMindMemory.read as jest.Mock;
    // 2,5 GB libres: un .gguf de 2 GB con repack no cabría en el plan
    // completo, pero el aviso solo sale si tampoco cabe sin él. Un .litertlm
    // de 2 GB con la ventana mínima sí cabe.
    memory.mockResolvedValueOnce({availBytes: 3 * GiB});
    expect(await llm.checkModelFit(2 * GiB, '/m/gemma.litertlm')).toBeNull();
    memory.mockResolvedValueOnce({availBytes: 2 * GiB});
    expect(await llm.checkModelFit(2 * GiB, '/m/gemma.litertlm')).not.toBeNull();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('avisos', () => {
  const base = {modelName: 'gemma.litertlm', gpuError: null, localRuntime: 'litert' as const};

  it('dice motor y acelerador', () => {
    expect(loadedText({...base, gpuEnabled: true})).toBe(
      'modelo cargado · gemma.litertlm · LiteRT · gpu',
    );
    expect(
      loadedText({...base, modelName: 'q.gguf', localRuntime: 'llama', gpuEnabled: false}),
    ).toBe('modelo cargado · q.gguf · cpu');
  });

  it('si la GPU falló, dice por qué en una línea corta', () => {
    const text = loadedText({
      ...base,
      gpuEnabled: false,
      gpuError: `OpenCL no disponible ${'x'.repeat(200)}\ntraza`,
    });
    expect(text).toMatch(/· cpu \(la GPU falló: OpenCL no disponible x+…\)$/);
    expect(text).not.toMatch(/traza/);
  });

  it('el modo reducido de LiteRT solo quita la GPU', () => {
    expect(reducedLoadText('litert')).toMatch(/ahora va en CPU$/);
    expect(reducedLoadText('llama')).toMatch(/menos contexto/);
  });
});
