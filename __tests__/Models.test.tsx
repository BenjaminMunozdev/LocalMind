/**
 * Pantalla de selector de modelos.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Text} from 'react-native';
import {Alert} from '../src/lib/dialog';
import Models from '../src/screens/Models';
import {
  DEFAULT_SETTINGS,
  type InstalledModel,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';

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

const GB = 1024 ** 3;

const CATALOG: InstalledModel[] = [
  {
    name: 'qwen2.5-coder-7b.gguf',
    fileName: 'qwen2.5-coder-7b.abc.gguf',
    path: '/models/qwen2.5-coder-7b.abc.gguf',
    sizeBytes: 4.1 * GB,
    isLoaded: true,
    runtime: 'llama',
    contextLength: 32768,
    quantization: 'Q4_K_M',
  },
  {
    name: 'phi-3.5-mini.gguf',
    fileName: 'phi-3.5-mini.def.gguf',
    path: '/models/phi-3.5-mini.def.gguf',
    sizeBytes: 2.2 * GB,
    isLoaded: false,
    runtime: 'llama',
    contextLength: 4096,
    quantization: 'Q4_K_M',
  },
];

function makeLlm(over: Partial<UseLlamaModel> = {}): UseLlamaModel {
  return {
    status: 'ready',
    modelName: 'qwen2.5-coder-7b.gguf',
    error: null,
    loadProgress: 100,
    gpuEnabled: false,
    gpuError: null,
    localRuntime: null,
    acceptsImages: false,
    visionError: null,
    attachMmproj: jest.fn(async () => false),
    detachMmproj: jest.fn(async () => {}),
    reducedLoad: false,
    memoryWarning: null,
    memoryExit: null,
    gpuChoice: null,
    lowMemory: false,
    checkModelFit: jest.fn(async () => null),
    checkGpuStrain: jest.fn(async () => null),
    pickAndLoadModel: jest.fn(async () => {}),
    sendMessage: jest.fn(async () => ''),
    rewindTo: jest.fn(),
    stopGeneration: jest.fn(async () => {}),
    completeAside: jest.fn(),
    releaseModel: jest.fn(async () => {}),
    lastStats: null,
    turnStats: jest.fn(() => null),
    turnSources: jest.fn(() => null),
    contextUsage: null,
    processMemory: {usedBytes: 5.2 * GB, totalBytes: 16 * GB},
    refreshProcessMemory: jest.fn(async () => {}),
    listModels: jest.fn(async () => CATALOG),
    modelsVersion: 0,
    deleteModel: jest.fn(async () => {}),
    loadModelByPath: jest.fn(async () => {}),
    settings: DEFAULT_SETTINGS,
    updateSettings: jest.fn(),
    usingJinja: true,
    droppedTurns: 0,
    stoppedInBackground: 0,
    newConversation: jest.fn(),
    openConversation: jest.fn(),
    deleteConversation: jest.fn(),
    setConversationFavorite: jest.fn(),
    listConversations: jest.fn(() => ({
      sessions: [],
      dropped: 0,
      droppedAt: null,
    })),
    currentBlocks: jest.fn(() => []),
    conversationVersion: 0,
    currentConversationId: 'c-1',
    hasConversation: jest.fn(() => false),
    initialBlocks: [],
    persistChat: jest.fn(),
    persistPartial: jest.fn(),
    isInputBlocked: false,
    activeModel: null,
    activeProvider: null,
    conversationLeftDevice: false,
    selectRemoteModel: jest.fn(async () => {}),
    ...over,
  };
}

async function mount(llm: UseLlamaModel, onClose = () => {}) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Models llm={llm} onClose={onClose} onOpenCatalog={() => {}} onOpenDownload={() => {}} />);
  });
  return tree;
}

describe('Modelos', () => {
  it('resume el catálogo en la cabecera', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('modelos');
    expect(text).toContain('2 instalados');
    expect(text).toContain('6.3 GB en disco');
    expect(text).toContain('1 en memoria');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('marca EN MEMORIA solo el modelo cargado', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('EN MEMORIA');
    expect(text.match(/EN MEMORIA/g)).toHaveLength(1);
    // El que no está cargado se anota como tal.
    expect(text).toContain('en disco');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('muestra los metadatos leídos del .gguf', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('4.1 GB');
    expect(text).toContain('Q4_K_M');
    expect(text).toContain('ctx 32.768');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('omite el metadato que no se pudo leer, sin dejar hueco', async () => {
    const llm = makeLlm({
      listModels: jest.fn(async () => [
        {...CATALOG[1], contextLength: undefined, quantization: undefined},
      ]),
    });
    const tree = await mount(llm);
    const text = textOf(tree);

    expect(text).toContain('2.2 GB');
    expect(text).not.toContain('ctx ');
    expect(text).not.toContain('· ·');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('carga por ruta el modelo que se toca y cierra', async () => {
    const onClose = jest.fn();
    const llm = makeLlm();
    const tree = await mount(llm, onClose);

    const row = tree.root.findByProps({testID: `model-${CATALOG[1].fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });

    expect(llm.loadModelByPath).toHaveBeenCalledWith(
      CATALOG[1].path,
      CATALOG[1].name,
    );
    expect(onClose).toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si probablemente no cabe, pregunta antes de cargar', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onClose = jest.fn();
    const llm = makeLlm({
      checkModelFit: jest.fn(async () => ({
        needBytes: 4.4 * GiB,
        availBytes: 3.3 * GiB,
      })),
    });
    const tree = await mount(llm, onClose);

    const row = tree.root.findByProps({testID: `model-${CATALOG[1].fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });

    expect(llm.checkModelFit).toHaveBeenCalledWith(
      CATALOG[1].sizeBytes,
      CATALOG[1].path,
    );
    expect(llm.loadModelByPath).not.toHaveBeenCalled();
    const [title, message, buttons] = spy.mock.calls[0] as any[];
    expect(title).toBe(CATALOG[1].name);
    expect(message).toContain('~4.4 GB');
    expect(message).toContain('~3.3 GB libres');

    // "cargar igual" carga; la decisión es del usuario.
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'cargar igual').onPress();
    });
    expect(llm.loadModelByPath).toHaveBeenCalledWith(
      CATALOG[1].path,
      CATALOG[1].name,
    );
    expect(onClose).toHaveBeenCalled();

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si cabría cerrando apps, lo dice y ofrece cargar en CPU un .litertlm', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const litert = {
      ...CATALOG[1],
      fileName: 'gemma-4-E4B-it.xyz.litertlm',
      path: '/models/gemma-4-E4B-it.xyz.litertlm',
      name: 'gemma-4-E4B-it.litertlm',
    };
    const llm = makeLlm({
      listModels: jest.fn(async () => [CATALOG[0], litert]),
      checkModelFit: jest.fn(async () => ({
        needBytes: 3.2 * GiB,
        availBytes: 2.1 * GiB,
        fitsAfterClosing: true,
      })),
    });
    const tree = await mount(llm, jest.fn());

    const row = tree.root.findByProps({testID: `model-${litert.fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('cierras otras apps');
    expect(message).toContain('LocalMind no puede hacerlo');
    expect(buttons.map((b: any) => b.text)).toEqual([
      'cancelar',
      'cargar en CPU',
      'cargar igual',
    ]);
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'cargar en CPU').onPress();
    });
    expect(llm.loadModelByPath).toHaveBeenCalledWith(litert.path, litert.name, {
      cpu: true,
    });

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un .litertlm grande avisa de la GPU y ofrece CPU', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const litert = {
      ...CATALOG[1],
      fileName: 'gemma-4-E4B-it.xyz.litertlm',
      path: '/models/gemma-4-E4B-it.xyz.litertlm',
      name: 'gemma-4-E4B-it.litertlm',
    };
    const llm = makeLlm({
      listModels: jest.fn(async () => [CATALOG[0], litert]),
      checkGpuStrain: jest.fn(async () => ({needBytes: 3.2 * GiB, gpuOnly: false})),
    });
    const tree = await mount(llm, jest.fn());
    const row = tree.root.findByProps({testID: `model-${litert.fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('~3.2 GB');
    expect(message).toContain('sin reserva');
    expect(buttons.map((b: any) => b.text)).toEqual([
      'cancelar',
      'GPU igual',
      'cargar en CPU',
    ]);
    // El aviso de GPU reemplaza al de memoria: no se pregunta dos veces.
    expect(llm.checkModelFit).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'GPU igual').onPress();
    });
    expect(llm.loadModelByPath).toHaveBeenCalledWith(litert.path, litert.name, {
      cpu: false,
    });

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un «-gpu» grande avisa, pero sin CPU: no corre en CPU', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const litert = {
      ...CATALOG[1],
      fileName: 'gemma-4-E4B-it-gpu.xyz.litertlm',
      path: '/models/gemma-4-E4B-it-gpu.litertlm',
      name: 'gemma-4-E4B-it-gpu.litertlm',
    };
    const llm = makeLlm({
      listModels: jest.fn(async () => [CATALOG[0], litert]),
      checkGpuStrain: jest.fn(async () => ({needBytes: 3 * GiB, gpuOnly: true})),
    });
    const tree = await mount(llm, jest.fn());
    const row = tree.root.findByProps({testID: `model-${litert.fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('solo corre en GPU');
    expect(buttons.map((b: any) => b.text)).toEqual(['cancelar', 'cargar igual']);
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'cargar igual').onPress();
    });
    // Queda elegida la GPU: el arranque no vuelve a preguntar.
    expect(llm.loadModelByPath).toHaveBeenCalledWith(litert.path, litert.name, {
      cpu: false,
    });

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un «-gpu» que cabría cerrando apps no ofrece CPU', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const litert = {
      ...CATALOG[1],
      fileName: 'gemma-4-E2B-it-gpu.xyz.litertlm',
      path: '/models/gemma-4-E2B-it-gpu.litertlm',
      name: 'gemma-4-E2B-it-gpu.litertlm',
    };
    const llm = makeLlm({
      listModels: jest.fn(async () => [CATALOG[0], litert]),
      checkModelFit: jest.fn(async () => ({
        needBytes: 2.2 * GiB,
        availBytes: 1.4 * GiB,
        fitsAfterClosing: true,
      })),
    });
    const tree = await mount(llm, jest.fn());
    const row = tree.root.findByProps({testID: `model-${litert.fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    const [, , buttons] = spy.mock.calls[0] as any[];
    expect(buttons.map((b: any) => b.text)).toEqual(['cancelar', 'cargar igual']);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con CPU elegida, la pulsación larga ofrece GPU además de borrar', async () => {
    const {resetAll, saveBackendChoice} = require('../src/lib/storage');
    resetAll();
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const litert = {
      ...CATALOG[1],
      fileName: 'gemma-4-E4B-it.xyz.litertlm',
      path: '/models/gemma-4-E4B-it.xyz.litertlm',
      name: 'gemma-4-E4B-it.litertlm',
    };
    saveBackendChoice(litert.path, 'cpu');
    const llm = makeLlm({listModels: jest.fn(async () => [CATALOG[0], litert])});
    const tree = await mount(llm, jest.fn());
    const row = tree.root.findByProps({testID: `model-${litert.fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onLongPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('CPU');
    expect(buttons.map((b: any) => b.text)).toEqual([
      'cancelar',
      'borrar',
      'cargar en GPU',
    ]);
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'cargar en GPU').onPress();
    });
    expect(llm.loadModelByPath).toHaveBeenCalledWith(litert.path, litert.name, {
      cpu: false,
    });

    resetAll();
    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un .gguf que cabría cerrando apps no ofrece CPU: ya va en CPU', async () => {
    const GiB = 1024 ** 3;
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({
      checkModelFit: jest.fn(async () => ({
        needBytes: 3 * GiB,
        availBytes: 2 * GiB,
        fitsAfterClosing: true,
      })),
    });
    const tree = await mount(llm, jest.fn());
    const row = tree.root.findByProps({testID: `model-${CATALOG[1].fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    const [, , buttons] = spy.mock.calls[0] as any[];
    expect(buttons.map((b: any) => b.text)).toEqual(['cancelar', 'cargar igual']);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('no recarga el modelo que ya está en memoria', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);

    const row = tree.root.findByProps({testID: `model-${CATALOG[0].fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });

    expect(llm.loadModelByPath).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('entre modelos locales conserva la conversación sin preguntar', async () => {
    // El cambio rápido de modelo es el caso de uso: un diálogo en cada cambio
    // lo mataría. Solo se pregunta al pasar a un remoto (ver remoteSelector).
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({hasConversation: jest.fn(() => true)});
    const tree = await mount(llm);

    const row = tree.root.findByProps({testID: `model-${CATALOG[1].fileName}`});
    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });

    expect(spy).not.toHaveBeenCalled();
    expect(llm.newConversation).not.toHaveBeenCalled();
    expect(llm.loadModelByPath).toHaveBeenCalledWith(
      CATALOG[1].path,
      CATALOG[1].name,
    );

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin conversación que perder, cambia de modelo sin preguntar', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({hasConversation: jest.fn(() => false)});
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root
        .findByProps({testID: `model-${CATALOG[1].fileName}`})
        .props.onPress();
    });

    expect(spy).not.toHaveBeenCalled();
    expect(llm.loadModelByPath).toHaveBeenCalled();

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('vuelve a pedir la lista cuando cambia modelsVersion', async () => {
    const llm = makeLlm();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Models llm={llm} onClose={() => {}} onOpenCatalog={() => {}} onOpenDownload={() => {}} />);
    });
    expect(llm.listModels).toHaveBeenCalledTimes(1);

    await ReactTestRenderer.act(async () => {
      tree.update(
        <Models
          llm={{...llm, modelsVersion: 1}}
          onClose={() => {}}
          onOpenCatalog={() => {}}
          onOpenDownload={() => {}}
        />,
      );
    });
    expect(llm.listModels).toHaveBeenCalledTimes(2);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('dice qué hacer cuando no hay ningún modelo importado', async () => {
    const tree = await mount(makeLlm({listModels: jest.fn(async () => [])}));
    const text = textOf(tree);

    expect(text).toContain('Todavía no hay modelos');
    expect(text).toContain('importar modelo');
    expect(text).not.toContain('EN MEMORIA');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('anuncia el borrado en la fila al tocarla, no solo en el pie', async () => {
    const tree = await mount(makeLlm());
    const row = tree.root.findByProps({testID: `model-${CATALOG[1].fileName}`});

    expect(textOf(tree)).not.toContain('mantener para borrar');

    await ReactTestRenderer.act(async () => {
      row.props.onPressIn();
    });
    expect(textOf(tree)).toContain('mantener para borrar');

    await ReactTestRenderer.act(async () => {
      row.props.onPressOut();
    });
    expect(textOf(tree)).not.toContain('mantener para borrar');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('etiqueta la barra como memoria del proceso, no del modelo', async () => {
    const tree = await mount(makeLlm());
    const labels = tree.root
      .findAllByType(Text)
      .map(n => (typeof n.props.children === 'string' ? n.props.children : ''))
      .join(' ');

    expect(textOf(tree)).toContain('del proceso');
    expect(labels).not.toContain('del modelo');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('lector de imágenes (mmproj)', () => {
  const litert: InstalledModel = {
    ...CATALOG[1],
    fileName: 'gemma-4-E2B-it.xyz.litertlm',
    path: '/models/gemma-4-E2B-it.xyz.litertlm',
    name: 'gemma-4-E2B-it.litertlm',
    runtime: 'litert',
  };

  it('el «+» sale solo en los .gguf y ofrece agregar el lector', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({listModels: jest.fn(async () => [CATALOG[1], litert])});
    const tree = await mount(llm);

    expect(tree.root.findAllByProps({testID: `options-${litert.fileName}`})).toHaveLength(0);
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: `options-${CATALOG[1].fileName}`}).props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('mmproj');
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'agregar lector').onPress();
    });
    expect(llm.attachMmproj).toHaveBeenCalledWith(CATALOG[1]);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con lector, la fila lo dice, suma su peso y deja quitarlo', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const withReader: InstalledModel = {
      ...CATALOG[1],
      mmproj: {fileName: 'mmproj-phi.q.gguf', name: 'mmproj-phi.gguf', sizeBytes: 0.3 * GB},
    };
    const llm = makeLlm({listModels: jest.fn(async () => [withReader])});
    const tree = await mount(llm);

    const text = textOf(tree);
    expect(text).toContain('2.5 GB');
    expect(text).toContain('lee imágenes');
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: `options-${withReader.fileName}`}).props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any[];
    expect(message).toContain('mmproj-phi.gguf');
    await ReactTestRenderer.act(async () => {
      buttons.find((b: any) => b.text === 'quitar lector').onPress();
    });
    expect(llm.detachMmproj).toHaveBeenCalledWith(withReader);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
