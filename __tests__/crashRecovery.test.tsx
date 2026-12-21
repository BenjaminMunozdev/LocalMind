/**
 * Sobrevivir a que Android mate el proceso.
 *
 * Con un modelo de varios GB mapeado, irse a segundo plano a media respuesta
 * es la forma normal de perderla. Lo que se prueba aquí es que el turno se va
 * guardando mientras ocurre —la pregunta en cuanto se envía, lo generado cada
 * pocos segundos— y que al volver está todo, marcado como incompleto, sin que
 * cada token toque el disco.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {AppState, NativeModules, TextInput} from 'react-native';

/** Palancas del mock, para detener la generación o la carga a voluntad. */
const mockCtl: {
  feed: ((data: any) => void) | null;
  hold: Promise<void>;
  releaseHold: () => void;
  holdLoad: Promise<void> | null;
  releaseLoad: () => void;
} = {
  feed: null,
  hold: Promise.resolve(),
  releaseHold: () => {},
  holdLoad: null,
  releaseLoad: () => {},
};

const mockContext = {
  gpu: false,
  isJinjaSupported: () => true,
  getFormattedChat: jest.fn(async () => ({prompt: 'ok'})),
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    mockCtl.feed = onToken;
    onToken({token: 'la memoria', content: 'la memoria'});
    // Aquí se queda el turno: a medias, como cuando el sistema mata.
    await mockCtl.hold;
    return {
      text: 'la memoria se va en el kv cache',
      content: 'la memoria se va en el kv cache',
      interrupted: false,
      stopped_eos: true,
      tokens_predicted: 7,
      tokens_evaluated: 9,
      timings: {
        predicted_per_second: 10,
        predicted_per_token_ms: 100,
        prompt_ms: 1,
      },
    };
  }),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_p: any, onProgress?: (n: number) => void) => {
    onProgress?.(40);
    if (mockCtl.holdLoad) {
      await mockCtl.holdLoad;
    }
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import Conversation from '../src/screens/Conversation';
import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {loadChatState, startLaunchSession} from '../src/lib/chats';
import {pick} from '@react-native-documents/picker';
import {createMMKV} from 'react-native-mmkv';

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

/** Los oyentes de AppState que haya montado la pantalla. */
let appStateListeners: Array<(state: string) => void> = [];

async function goToBackground() {
  await ReactTestRenderer.act(async () => {
    appStateListeners.forEach(listener => listener('background'));
  });
}

const QUESTION = 'por qué se come la memoria';

beforeEach(() => {
  resetAll();
  mockCtl.feed = null;
  mockCtl.holdLoad = null;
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
});

afterEach(() => {
  // El turno se suelta al final: dejarlo colgado no rompe nada, pero así el
  // mock queda limpio para el siguiente test.
  mockCtl.releaseHold();
  jest.restoreAllMocks();
});

describe('el turno en curso se guarda mientras ocurre', () => {
  it('la pregunta entra en el almacén sin esperar a la respuesta', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, QUESTION);

    // La generación sigue abierta y aun así ya hay algo guardado.
    const saved = loadChatState()!;
    expect(saved.blocks.map(b => b.text)).toContain(QUESTION);
    // Y con ella el contexto del modelo, para que no queden desalineados.
    // Marcada con su turno: el id del bloque, para poder editarla.
    const block = saved.blocks.find(b => b.text === QUESTION)!;
    expect(saved.messages).toContainEqual({role: 'user', content: QUESTION, turn: block.id});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('lo generado se guarda marcado, no como respuesta cerrada', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, QUESTION);

    const saved = loadChatState()!;
    const partial = saved.blocks.find(b => b.partial);
    expect(partial).toBeDefined();
    expect(partial!.kind).toBe('text');
    expect(partial!.text).toBe('la memoria');
    // Un turno cortado a mitad de frase no vuelve al contexto del modelo.
    expect(saved.messages.some(m => m.role === 'assistant')).toBe(false);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('pasar a segundo plano fuerza el guardado aunque no toque', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, QUESTION);

    // Más tokens dentro del intervalo: el hook se autolimita y no escribe.
    await ReactTestRenderer.act(async () => {
      mockCtl.feed!({token: ' se va', content: 'la memoria se va'});
    });
    expect(loadChatState()!.blocks.find(b => b.partial)!.text).toBe(
      'la memoria',
    );

    // Irse a segundo plano es el último aviso antes de morir.
    await goToBackground();
    expect(loadChatState()!.blocks.find(b => b.partial)!.text).toBe(
      'la memoria se va',
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('generar no escribe en disco token a token', async () => {
    const tree = await mount();
    await loadModel();
    await ask(tree, QUESTION);

    const store = createMMKV({id: 'localmind'});
    const writes = jest.spyOn(store, 'set');

    let acc = 'la memoria';
    await ReactTestRenderer.act(async () => {
      for (let i = 0; i < 60; i++) {
        acc += ' tok';
        mockCtl.feed!({token: ' tok', content: acc});
      }
    });

    // Sesenta tokens dentro del mismo intervalo: ninguna escritura, porque la
    // del envío acaba de ocurrir.
    expect(writes.mock.calls.length).toBe(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('al volver', () => {
  it('la pregunta y lo que alcanzó a escribirse siguen ahí', async () => {
    const first = await mount();
    await loadModel();
    await ask(first, QUESTION);
    await goToBackground();

    // El sistema mata el proceso: sin cierre limpio ni turno resuelto.
    await ReactTestRenderer.act(() => first.unmount());

    const second = await mount();
    const text = textOf(second);
    expect(text).toContain(QUESTION);
    expect(text).toContain('la memoria');
    expect(text).toContain('incompleto');
    expect(text).toContain('el modelo no lo recuerda');

    await ReactTestRenderer.act(() => second.unmount());
  });

  it('recarga el modelo enseñando el progreso y sin soltar la conversación', async () => {
    const first = await mount();
    await loadModel();
    await ask(first, QUESTION);
    await goToBackground();
    await ReactTestRenderer.act(() => first.unmount());

    // El .gguf sigue en disco: el arranque lo encuentra y lo recarga solo.
    const blobUtil = require('react-native-blob-util').default;
    blobUtil.fs.exists.mockResolvedValue(true);
    mockCtl.holdLoad = new Promise<void>(resolve => {
      mockCtl.releaseLoad = resolve;
    });

    const second = await mount();
    // Mientras recarga: progreso a la vista y la conversación en su sitio.
    const loading = textOf(second);
    expect(loading).toContain('Cargando');
    // textOf junta los nodos con espacios: el porcentaje llega partido.
    expect(loading).toMatch(/40 ?%/);
    expect(loading).toContain(QUESTION);

    await ReactTestRenderer.act(async () => {
      mockCtl.releaseLoad();
      await mockCtl.holdLoad;
    });

    expect(llm.status).toBe('ready');
    expect(textOf(second)).toContain(QUESTION);

    await ReactTestRenderer.act(() => second.unmount());
  });
});

describe('si Android la cerró por memoria', () => {
  /** El registro que deja Android cuando el lmkd mata la app trabajando. */
  const LOW_MEMORY_EXIT = {
    reason: 3,
    status: 0,
    importance: 125,
    timestamp: 0,
  };

  async function dieAndReopen() {
    const first = await mount();
    await loadModel();
    await ask(first, QUESTION);
    await goToBackground();
    await ReactTestRenderer.act(() => first.unmount());

    const blobUtil = require('react-native-blob-util').default;
    blobUtil.fs.exists.mockResolvedValue(true);
    blobUtil.fs.stat.mockResolvedValue({size: 1024});
    NativeModules.LocalMindMemory.lastExit.mockResolvedValueOnce(
      LOW_MEMORY_EXIT,
    );
    const {initLlama} = require('llama.rn');
    (initLlama as jest.Mock).mockClear();
    return mount();
  }

  it('no recarga solo: avisa y pide cerrar apps, con la conversación en su sitio', async () => {
    const second = await dieAndReopen();
    const {initLlama} = require('llama.rn');

    expect(initLlama).not.toHaveBeenCalled();
    expect(llm.status).toBe('idle');
    expect(llm.memoryExit?.name).toBe('modelo.gguf');
    const text = textOf(second);
    expect(text).toContain('por falta de memoria');
    expect(text).toContain('cierra las apps');
    expect(text).toContain(QUESTION);

    await ReactTestRenderer.act(() => second.unmount());
  });

  it('«recargar» carga el modelo si cabe y el aviso se va', async () => {
    const second = await dieAndReopen();
    const {initLlama} = require('llama.rn');

    await ReactTestRenderer.act(async () => {
      second.root.findByProps({testID: 'memory-exit-reload'}).props.onPress();
    });

    expect(initLlama).toHaveBeenCalledTimes(1);
    expect(llm.status).toBe('ready');
    expect(llm.memoryExit).toBeNull();
    expect(second.root.findAllByProps({testID: 'memory-exit'})).toHaveLength(0);

    await ReactTestRenderer.act(() => second.unmount());
  });

  /** Un turno terminado, la app muere y se abre como lo hace index.js. */
  async function finishDieAndLaunch(exit: object | null) {
    const first = await mount();
    await loadModel();
    await ask(first, QUESTION);
    await ReactTestRenderer.act(async () => {
      mockCtl.releaseHold();
    });
    await ReactTestRenderer.act(() => first.unmount());

    startLaunchSession();
    NativeModules.LocalMindMemory.lastExit.mockResolvedValueOnce(exit);
    return mount();
  }

  it('si murió por memoria, aunque fuera en segundo plano, vuelve la última conversación', async () => {
    const second = await finishDieAndLaunch({...LOW_MEMORY_EXIT, importance: 400});

    expect(textOf(second)).toContain(QUESTION);
    expect(llm.hasConversation()).toBe(true);

    await ReactTestRenderer.act(() => second.unmount());
  });

  it('cerrada a mano, abrir empieza en blanco', async () => {
    const second = await finishDieAndLaunch(null);

    expect(textOf(second)).not.toContain(QUESTION);
    expect(llm.hasConversation()).toBe(false);

    await ReactTestRenderer.act(() => second.unmount());
  });

  it('un cierre en caché (importancia 400) recarga como siempre', async () => {
    const first = await mount();
    await loadModel();
    await ReactTestRenderer.act(() => first.unmount());

    const blobUtil = require('react-native-blob-util').default;
    blobUtil.fs.exists.mockResolvedValue(true);
    NativeModules.LocalMindMemory.lastExit.mockResolvedValueOnce({
      ...LOW_MEMORY_EXIT,
      importance: 400,
    });
    const second = await mount();

    expect(llm.status).toBe('ready');
    expect(llm.memoryExit).toBeNull();

    await ReactTestRenderer.act(() => second.unmount());
  });
});

