/**
 * Turnos con un modelo remoto, a través del hook y la pantalla reales.
 *
 * Lo que se prueba es lo que pide el diseño: con un remoto activo la
 * maquinaria local no se toca —ni llama.rn, ni servicio, ni wake lock, ni
 * lectura de memoria—, los tokens llegan por el mismo camino que en local, y
 * una conversación que no cabe se recorta y se reintenta una vez.
 *
 * El transporte HTTP se sustituye por un servidor falso: el cliente y el
 * motor remoto son los de verdad.
 *
 * @format
 */

import React from 'react';
import {AppState, NativeModules, TextInput} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';

/* ─── llama.rn ─── */

const mockContext = {
  gpu: false,
  completion: jest.fn(async (_p: any, onToken: (d: any) => void) => {
    onToken({token: 'local'});
    return {text: 'local', interrupted: false, tokens_predicted: 1, tokens_evaluated: 1};
  }),
  stopCompletion: jest.fn(async () => {}),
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

/* ─── Servidor falso ─── */

interface MockRequest {
  url: string;
  headers: Record<string, string>;
  body: any;
}
type Reply = (handlers: any) => Promise<'complete' | 'aborted'>;

const mockServer = {
  requests: [] as MockRequest[],
  replies: [] as Reply[],
};

jest.mock('../src/lib/openai/transport', () => {
  const actual = jest.requireActual('../src/lib/openai/transport');
  return {
    ...actual,
    xhrTransport: (request: any, handlers: any) => {
      mockServer.requests.push({
        url: request.url,
        headers: request.headers,
        body: request.body ? JSON.parse(request.body) : null,
      });
      const reply = mockServer.replies.shift();
      if (!reply) {
        throw new Error('petición no prevista');
      }
      let aborted!: (v: 'aborted') => void;
      const abortion = new Promise<'aborted'>(resolve => {
        aborted = resolve;
      });
      return {
        done: Promise.race([reply(handlers), abortion]),
        abort: () => aborted('aborted'),
      };
    },
  };
});

import Conversation from '../src/screens/Conversation';
import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {initLlama} from 'llama.rn';
import DeviceInfo from 'react-native-device-info';
import {pick} from '@react-native-documents/picker';
import {saveProvider} from '../src/lib/providers';
import {
  loadActiveModel,
  resetAll,
  saveActiveModel,
  upsertProvider,
  type StoredProvider,
} from '../src/lib/storage';
import {loadIndex, saveChatState} from '../src/lib/chats';

const keepAlive = NativeModules.LocalMindKeepAlive;
const secrets = NativeModules.LocalMindSecretStore;
const KEY = 'sk-or-v1-0123456789abcdef';
const MODEL = 'anthropic/claude-sonnet-4.5';

/* ─── Respuestas ─── */

const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`;

function streams(parts: string[], usage?: {prompt: number; completion: number}): Reply {
  return async handlers => {
    handlers.onHead(200, () => null);
    parts.forEach((part, i) =>
      handlers.onText(chunk({content: part}, i === parts.length - 1 ? 'stop' : null)),
    );
    if (usage) {
      handlers.onText(
        `data: ${JSON.stringify({
          choices: [],
          usage: {prompt_tokens: usage.prompt, completion_tokens: usage.completion},
        })}\n\n`,
      );
    }
    handlers.onText('data: [DONE]\n\n');
    return 'complete';
  };
}

function fails(status: number, body: unknown): Reply {
  return async handlers => {
    handlers.onHead(status, () => null);
    handlers.onText(JSON.stringify(body));
    return 'complete';
  };
}

const tooLong = (requested: number, max: number) =>
  fails(400, {error: {message: `prompt is too long: ${requested} tokens > ${max} maximum`}});

/* ─── Harness ─── */

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  llm = hook;
  return <Conversation llm={hook} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />;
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
  return walk(tree.toJSON()).replace(/\s+/g, ' ');
}

const flush = () => new Promise(resolve => setImmediate(resolve));

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

async function ask(tree: ReactTestRenderer.ReactTestRenderer, text: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(text);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
    // Lectura de la clave, petición y stream: todo asíncrono.
    for (let i = 0; i < 10; i++) {
      await flush();
    }
  });
}

async function selectRemote(provider: StoredProvider, model = MODEL) {
  await ReactTestRenderer.act(async () => {
    await llm.selectRemoteModel(provider.id, model);
  });
}

async function openRouter(): Promise<StoredProvider> {
  return saveProvider({
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    key: {kind: 'set', value: KEY},
  });
}

let appStateListeners: Array<(state: string) => void> = [];

beforeEach(() => {
  resetAll();
  secrets.__reset();
  mockServer.requests = [];
  mockServer.replies = [];
  appStateListeners = [];
  jest.clearAllMocks();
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
  jest.restoreAllMocks();
});

/* ─── Elegir ─── */

describe('elegir un modelo remoto', () => {
  it('suelta el .gguf y todo lo local, y lo deja dicho en el transcript', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(keepAlive.start).toHaveBeenCalled();

    await selectRemote(provider);

    expect(mockContext.release).toHaveBeenCalled();
    expect(keepAlive.stop).toHaveBeenCalled();
    expect(llm.status).toBe('ready');
    expect(llm.modelName).toBe(MODEL);
    expect(llm.activeModel).toEqual({kind: 'remote', providerId: provider.id, model: MODEL});
    expect(llm.activeProvider).toEqual({id: provider.id, name: 'openrouter'});
    expect(loadActiveModel()).toEqual({kind: 'remote', providerId: provider.id, model: MODEL});
    expect(textOf(tree)).toContain(
      `modelo remoto · openrouter · ${MODEL} · la conversación sale del dispositivo`,
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('volver a un .gguf lo carga de nuevo', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);
    expect(initLlama).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(initLlama).toHaveBeenCalledTimes(1);
    expect(llm.activeModel?.kind).toBe('local');
    expect(loadActiveModel()?.kind).toBe('local');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

/* ─── Turno ─── */

describe('turno remoto', () => {
  it('llega por el mismo camino que en local y no toca la maquinaria local', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);
    jest.clearAllMocks();

    mockServer.replies.push(streams(['Ho', 'la.'], {prompt: 12, completion: 3}));
    await ask(tree, 'hola');

    expect(textOf(tree)).toContain('Hola.');
    // Nada de llama.rn, ni servicio, ni wake lock, ni lectura de memoria.
    expect(initLlama).not.toHaveBeenCalled();
    expect(mockContext.completion).not.toHaveBeenCalled();
    expect(keepAlive.start).not.toHaveBeenCalled();
    expect(keepAlive.update).not.toHaveBeenCalled();
    expect(keepAlive.holdCpu).not.toHaveBeenCalled();
    expect(keepAlive.releaseCpu).not.toHaveBeenCalled();
    expect(DeviceInfo.getUsedMemory).not.toHaveBeenCalled();

    const [request] = mockServer.requests;
    expect(request.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(request.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(request.body.model).toBe(MODEL);
    expect(request.body.messages.map((m: any) => m.role)).toEqual(['system', 'user']);

    expect(llm.lastStats).toMatchObject({
      origin: 'remote',
      tokensKnown: true,
      tokensPredicted: 3,
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('la conversación queda marcada como salida del dispositivo, con su proveedor', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);
    expect(llm.conversationLeftDevice).toBe(false);

    mockServer.replies.push(streams(['ok']));
    await ask(tree, 'hola');

    expect(llm.conversationLeftDevice).toBe(true);
    const [meta] = loadIndex().sessions;
    expect(meta).toMatchObject({
      model: MODEL,
      provider: {id: provider.id, name: 'openrouter'},
      leftDevice: true,
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una respuesta cortada por max_tokens se dice como límite del proveedor', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(async handlers => {
      handlers.onHead(200, () => null);
      handlers.onText(chunk({content: 'una respuesta que se queda a me'}, 'length'));
      handlers.onText('data: [DONE]\n\n');
      return 'complete';
    });
    await ask(tree, 'hola');

    expect(mockServer.requests[0].body.max_tokens).toBe(8192);
    expect(llm.lastStats?.stopReason).toBe('limit');
    await ReactTestRenderer.act(async () => {
      tree.root
        .find(n => n.props.testID === 'speed-pill' && n.props.onPress)
        .props.onPress();
    });
    expect(textOf(tree)).toContain('límite del proveedor');
    expect(textOf(tree)).not.toContain('tope de salida');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin cuenta de tokens del proveedor no enseña tok/s ni tokens', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(streams(['sin', ' cuenta']));
    await ask(tree, 'hola');

    expect(llm.lastStats?.tokensKnown).toBe(false);
    const text = textOf(tree);
    expect(text).toContain('sin cuenta');
    expect(text).not.toContain('tok/s');
    expect(text).not.toMatch(/\d+ tok\b/);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una clave perdida se dice al enviar, sin llegar a la red', async () => {
    upsertProvider({
      id: 'p1',
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      hasKey: true,
      createdAt: 1,
    });
    const tree = await mount();
    await selectRemote({id: 'p1', name: 'groq', baseUrl: '', hasKey: true, createdAt: 1});

    await ask(tree, 'hola');

    expect(mockServer.requests).toHaveLength(0);
    expect(textOf(tree)).toContain('groq: clave perdida · vuelve a introducirla en ajustes');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('salir de la app con un remoto no suelta nada ni avisa de nada', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await ReactTestRenderer.act(async () => {
      llm.updateSettings({keepAlive: false});
    });
    await selectRemote(provider);

    await ReactTestRenderer.act(async () => {
      appStateListeners.forEach(listener => listener('background'));
      await flush();
    });

    expect(llm.stoppedInBackground).toBe(0);
    expect(llm.status).toBe('ready');
    expect(keepAlive.start).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

/* ─── Textos según el motor ─── */

describe('lo que la pantalla dice sobre adónde va lo escrito', () => {
  it('con un .gguf: el nombre del archivo, y nada toca la red', async () => {
    const tree = await mount();
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
      await llm.newConversation();
    });
    const text = textOf(tree);
    // El selector, junto al cuadro de texto, lo muestra sin la extensión.
    expect(text).toContain('modelo');
    expect(text).toContain('lo que escribas no sale de él.');
    expect(text).not.toContain('se envía a');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con un remoto: el modelo, y que todo se le envía al proveedor', async () => {
    const provider = await openRouter();
    saveActiveModel({kind: 'remote', providerId: provider.id, model: MODEL});
    const tree = await mount();
    const text = textOf(tree);

    expect(text).toContain(MODEL);
    expect(text).toContain(
      'Lo que escribas se envía a openrouter, junto con toda la conversación.',
    );
    expect(text).not.toContain('toca la red');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el prefijo models/ de Gemini no se enseña, pero sí se envía', async () => {
    const gemini = await saveProvider({
      name: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      key: {kind: 'set', value: 'AIza-prueba-0123456789'},
    });
    const tree = await mount();
    await selectRemote(gemini, 'models/gemini-3.8-flash');

    mockServer.replies.push(streams(['hola']));
    await ask(tree, 'hola');

    const text = textOf(tree);
    // Cabecera y aviso de modelo remoto, sin el prefijo.
    expect(llm.modelName).toBe('gemini-3.8-flash');
    expect(text).toContain('modelo remoto · gemini · gemini-3.8-flash ·');
    expect(text).not.toContain('models/');
    // Al proveedor le llega el id tal cual lo dio su lista.
    expect(mockServer.requests[0].body.model).toBe('models/gemini-3.8-flash');
    expect(llm.activeModel).toMatchObject({model: 'models/gemini-3.8-flash'});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el nombre del proveedor es el de ahora, no el de cuando se eligió', async () => {
    const provider = await openRouter();
    saveActiveModel({kind: 'remote', providerId: provider.id, model: MODEL});
    await saveProvider({
      id: provider.id,
      name: 'or-casa',
      baseUrl: 'https://openrouter.ai/api/v1',
      key: {kind: 'keep'},
    });
    const tree = await mount();
    expect(textOf(tree)).toContain('se envía a or-casa');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

/* ─── Arranque ─── */

describe('arranque con un remoto guardado', () => {
  it('está listo desde el primer render, sin levantar llama.rn', async () => {
    const provider = await openRouter();
    saveActiveModel({kind: 'remote', providerId: provider.id, model: MODEL});

    const tree = await mount();
    expect(llm.status).toBe('ready');
    expect(llm.modelName).toBe(MODEL);
    expect(initLlama).not.toHaveBeenCalled();
    expect(keepAlive.start).not.toHaveBeenCalled();

    mockServer.replies.push(streams(['listo']));
    await ask(tree, 'hola');
    expect(textOf(tree)).toContain('listo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un remoto cuyo proveedor ya no existe no arranca y se suelta', async () => {
    saveActiveModel({kind: 'remote', providerId: 'borrado', model: MODEL});
    const tree = await mount();
    expect(llm.status).toBe('idle');
    expect(llm.activeModel).toBeNull();
    expect(loadActiveModel()).toBeNull();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

/* ─── Ventana excedida ─── */

describe('conversación que no cabe', () => {
  /** Una conversación anterior de tres pares, guardada antes de arrancar. */
  function seedHistory() {
    const messages = [];
    const blocks = [];
    for (let i = 0; i < 3; i++) {
      messages.push({role: 'user' as const, content: `pregunta ${i} ${'x'.repeat(200)}`});
      messages.push({role: 'assistant' as const, content: `respuesta ${i} ${'y'.repeat(200)}`});
      blocks.push({id: `u-${i}`, kind: 'user' as const, text: `pregunta ${i}`});
      blocks.push({id: `t-${i}`, kind: 'text' as const, text: `respuesta ${i}`});
    }
    saveChatState(blocks, messages);
  }

  it('recorta los turnos más antiguos, reintenta una vez y lo anuncia', async () => {
    seedHistory();
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(tooLong(2000, 1000), streams(['cabe']));
    await ask(tree, 'la nueva');

    expect(mockServer.requests).toHaveLength(2);
    const first = mockServer.requests[0].body.messages;
    const second = mockServer.requests[1].body.messages;
    expect(second.length).toBeLessThan(first.length);
    // Ni el system prompt ni la pregunta se tocan, y lo primero tras el
    // system prompt es del usuario.
    expect(second[0].role).toBe('system');
    expect(second[1].role).toBe('user');
    expect(second[second.length - 1]).toEqual({role: 'user', content: 'la nueva'});

    const text = textOf(tree);
    expect(text).toContain('cabe');
    expect(text).toContain('historial recortado');
    expect(llm.droppedTurns).toBeGreaterThan(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si ni recortando cabe, lo dice con lo que se puede hacer', async () => {
    seedHistory();
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(tooLong(2000, 1000), tooLong(1500, 1000));
    await ask(tree, 'la nueva');

    expect(mockServer.requests).toHaveLength(2);
    expect(textOf(tree)).toContain(
      'Tampoco cabe recortando el historial: empieza una conversación nueva o usa un modelo con más ventana.',
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si solo está la pregunta, no hay nada que recortar y no se reintenta', async () => {
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(tooLong(9000, 1000));
    await ask(tree, 'una pregunta enorme');

    expect(mockServer.requests).toHaveLength(1);
    expect(textOf(tree)).toContain('Ni sin historial cabe');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('otro error no se reintenta', async () => {
    seedHistory();
    const provider = await openRouter();
    const tree = await mount();
    await selectRemote(provider);

    mockServer.replies.push(fails(401, {error: {message: 'bad key'}}));
    await ask(tree, 'hola');

    expect(mockServer.requests).toHaveLength(1);
    expect(textOf(tree)).toContain('openrouter rechazó la clave (401)');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
