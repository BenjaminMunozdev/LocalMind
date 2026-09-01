/**
 * Gestión de varios .gguf a la vez.
 *
 * Cargar un modelo nunca borra otro, y deleteModel solo suelta el contexto
 * si el modelo que se borra es de verdad el que está mapeado en memoria.
 *
 * @format
 */

import React, {useEffect} from 'react';
import ReactTestRenderer from 'react-test-renderer';

const mockContext = {
  gpu: false,
  completion: jest.fn(async () => ({text: '', interrupted: false})),
  stopCompletion: jest.fn(async () => {}),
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

import {
  modelFileName,
  useLlamaModel,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';
import {pickSingle} from 'react-native-document-picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {loadModelRef, resetAll} from '../src/lib/storage';

const fsMock = ReactNativeBlobUtil.fs as unknown as {
  unlink: jest.Mock;
  exists: jest.Mock;
  ls: jest.Mock;
  stat: jest.Mock;
};

let llm!: UseLlamaModel;

function Harness() {
  llm = useLlamaModel();
  useEffect(() => {}, []);
  return null;
}

const MODEL_A = {uri: 'content://a', name: 'model.gguf', size: 100};
// Mismo nombre, distinto archivo: el caso que antes se pisaba.
const MODEL_B = {uri: 'content://b', name: 'model.gguf', size: 200};

const pathOf = (m: typeof MODEL_A) =>
  `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/models/${modelFileName(
    m.name,
    m.size,
    m.uri,
  )}`;

async function pick(model: typeof MODEL_A) {
  (pickSingle as jest.Mock).mockResolvedValue({...model, fileCopyUri: null});
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
}

beforeEach(() => {
  resetAll();
  jest.clearAllMocks();
  fsMock.exists.mockResolvedValue(false);
  fsMock.ls.mockResolvedValue([]);
  fsMock.stat.mockResolvedValue({size: 0});
  fsMock.unlink.mockResolvedValue(undefined);
});

describe('gestión de modelos', () => {
  it('dos .gguf homónimos conviven en rutas distintas', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    await pick(MODEL_A);
    const pathA = loadModelRef()!.path;

    await pick(MODEL_B);
    const pathB = loadModelRef()!.path;

    expect(pathA).not.toBe(pathB);
    // Cambiar de modelo no borra el anterior del disco.
    expect(fsMock.unlink).not.toHaveBeenCalledWith(pathA);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar un modelo que no está cargado no suelta el contexto actual', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    await pick(MODEL_A);
    await pick(MODEL_B);
    expect(llm.status).toBe('ready');

    mockContext.release.mockClear();

    await ReactTestRenderer.act(async () => {
      await llm.deleteModel(modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri));
    });

    expect(fsMock.unlink).toHaveBeenCalledWith(pathOf(MODEL_A));
    // B sigue mapeado y utilizable.
    expect(mockContext.release).not.toHaveBeenCalled();
    expect(llm.status).toBe('ready');
    expect(loadModelRef()!.path).toBe(pathOf(MODEL_B));

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar el modelo cargado sí lo libera y limpia la referencia', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    await pick(MODEL_A);
    mockContext.release.mockClear();

    await ReactTestRenderer.act(async () => {
      await llm.deleteModel(modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri));
    });

    expect(mockContext.release).toHaveBeenCalled();
    expect(fsMock.unlink).toHaveBeenCalledWith(pathOf(MODEL_A));
    expect(loadModelRef()).toBeNull();
    expect(llm.status).toBe('idle');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('listModels devuelve el nombre visible y el nombre en disco', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const onDisk = modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri);
    fsMock.exists.mockResolvedValue(true);
    fsMock.ls.mockResolvedValue([onDisk, 'notas.txt']);
    fsMock.stat.mockResolvedValue({size: 100});

    let models: Awaited<ReturnType<UseLlamaModel['listModels']>> = [];
    await ReactTestRenderer.act(async () => {
      models = await llm.listModels();
    });

    expect(models).toHaveLength(1);
    expect(models[0].name).toBe('model.gguf');
    expect(models[0].fileName).toBe(onDisk);
    expect(models[0].sizeBytes).toBe(100);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('isLoaded marca solo el modelo mapeado en memoria', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const diskA = modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri);
    const diskB = modelFileName(MODEL_B.name, MODEL_B.size, MODEL_B.uri);

    await pick(MODEL_A);
    await pick(MODEL_B);

    fsMock.exists.mockResolvedValue(true);
    fsMock.ls.mockResolvedValue([diskA, diskB]);

    let models: Awaited<ReturnType<UseLlamaModel['listModels']>> = [];
    await ReactTestRenderer.act(async () => {
      models = await llm.listModels();
    });

    expect(models.find(m => m.fileName === diskB)!.isLoaded).toBe(true);
    expect(models.find(m => m.fileName === diskA)!.isLoaded).toBe(false);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('isLoaded se recomputa tras liberar: no queda cacheado', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const diskA = modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri);
    await pick(MODEL_A);

    fsMock.exists.mockResolvedValue(true);
    fsMock.ls.mockResolvedValue([diskA]);

    let before: Awaited<ReturnType<UseLlamaModel['listModels']>> = [];
    await ReactTestRenderer.act(async () => {
      before = await llm.listModels();
    });
    expect(before[0].isLoaded).toBe(true);

    const versionBefore = llm.modelsVersion;
    await ReactTestRenderer.act(async () => {
      await llm.releaseModel();
    });

    // La señal cambia, así que la UI sabe que debe volver a pedir la lista.
    expect(llm.modelsVersion).toBeGreaterThan(versionBefore);

    let after: Awaited<ReturnType<UseLlamaModel['listModels']>> = [];
    await ReactTestRenderer.act(async () => {
      after = await llm.listModels();
    });
    expect(after[0].isLoaded).toBe(false);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('modelsVersion cambia al cargar y al borrar', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const atStart = llm.modelsVersion;
    await pick(MODEL_A);
    const afterLoad = llm.modelsVersion;
    expect(afterLoad).toBeGreaterThan(atStart);

    await ReactTestRenderer.act(async () => {
      await llm.deleteModel(modelFileName(MODEL_A.name, MODEL_A.size, MODEL_A.uri));
    });
    expect(llm.modelsVersion).toBeGreaterThan(afterLoad);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
