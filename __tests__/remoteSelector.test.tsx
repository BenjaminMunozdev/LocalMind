/**
 * Selector con modelos locales y remotos juntos, catálogo de un proveedor y
 * la política de cambio de modelo.
 *
 * @format
 */

import React from 'react';
import {Alert} from '../src/lib/dialog';
import ReactTestRenderer from 'react-test-renderer';

jest.mock('../src/lib/openai/client', () => {
  const actual = jest.requireActual('../src/lib/openai/client');
  return {...actual, listModels: jest.fn()};
});

import Catalog from '../src/screens/Catalog';
import Models from '../src/screens/Models';
import Settings from '../src/screens/Settings';
import {DEFAULT_SETTINGS, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {listModels} from '../src/lib/openai/client';
import {ProviderError} from '../src/lib/openai/errors';
import {saveProvider} from '../src/lib/providers';
import {
  loadCatalog,
  loadFavorites,
  resetAll,
  saveCatalog,
  setFavorite,
  upsertProvider,
  type ActiveModel,
  type StoredProvider,
} from '../src/lib/storage';

const {NativeModules} = require('react-native');
const secrets = NativeModules.LocalMindSecretStore;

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

const byId = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
  tree.root.findByProps({testID: id});
const has = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
  tree.root.findAllByProps({testID: id}).length > 0;

function makeLlm(over: Partial<UseLlamaModel> = {}): UseLlamaModel {
  return {
    status: 'ready',
    modelName: null,
    processMemory: null,
    refreshProcessMemory: jest.fn(async () => {}),
    listModels: jest.fn(async () => []),
    modelsVersion: 0,
    pickAndLoadModel: jest.fn(async () => {}),
    loadModelByPath: jest.fn(async () => {}),
    deleteModel: jest.fn(async () => {}),
    hasConversation: jest.fn(() => false),
    newConversation: jest.fn(),
    conversationLeftDevice: false,
    activeModel: null,
    activeProvider: null,
    selectRemoteModel: jest.fn(async () => {}),
    settings: DEFAULT_SETTINGS,
    updateSettings: jest.fn(),
    lowMemory: false,
    usingJinja: true,
    ...over,
  } as unknown as UseLlamaModel;
}

/**
 * Árboles montados en el test. Desmontarlos al final apaga los temporizadores
 * de las listas virtualizadas, que si no siguen vivos después del test.
 */
const mounted: ReactTestRenderer.ReactTestRenderer[] = [];

async function mountModels(llm: UseLlamaModel) {
  const onClose = jest.fn();
  const onOpenCatalog = jest.fn();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <Models llm={llm} onClose={onClose} onOpenCatalog={onOpenCatalog} onOpenDownload={() => {}} />,
    );
  });
  mounted.push(tree);
  return {tree, onClose, onOpenCatalog};
}

async function mountCatalog(llm: UseLlamaModel, providerId: string) {
  const onClose = jest.fn();
  const onPicked = jest.fn();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <Catalog llm={llm} providerId={providerId} onClose={onClose} onPicked={onPicked} />,
    );
  });
  mounted.push(tree);
  return {tree, onClose, onPicked};
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, id: string) {
  await ReactTestRenderer.act(async () => {
    await byId(tree, id).props.onPress();
  });
}

let provider: StoredProvider;

beforeEach(async () => {
  resetAll();
  secrets.__reset();
  jest.clearAllMocks();
  provider = await saveProvider({
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    key: {kind: 'set', value: 'sk-or-v1-0123456789abcdef'},
  });
});

afterEach(async () => {
  const trees = mounted.splice(0);
  await ReactTestRenderer.act(async () => {
    trees.forEach(t => t.unmount());
  });
  jest.restoreAllMocks();
});

/* ─── Selector ─── */

describe('selector', () => {
  it('junta locales y remotos: favoritos por proveedor y el acceso a su lista', async () => {
    saveCatalog(provider.id, [
      {id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextLength: 1000000},
      {id: 'anthropic/claude-opus-4.1'},
    ]);
    setFavorite(provider.id, 'anthropic/claude-sonnet-4.5', true);

    const {tree, onOpenCatalog} = await mountModels(makeLlm());
    const text = textOf(tree);
    expect(text).toContain('EN ESTE EQUIPO');
    expect(text).toContain('OPENROUTER');
    expect(text).toContain('Claude Sonnet 4.5');
    expect(text).toContain('anthropic/claude-sonnet-4.5 · ctx 1.000.000 · sale del dispositivo');
    // Solo los favoritos: la lista completa está un paso más allá.
    expect(text).not.toContain('claude-opus-4.1');
    expect(text).toContain('todos los modelos ▸');
    expect(text).toContain('2 en la lista');
    expect(text).toContain('1 remotos');

    await press(tree, `catalog-${provider.id}`);
    expect(onOpenCatalog).toHaveBeenCalledWith(provider.id);
  });

  it('el remoto activo aparece aunque no sea favorito', async () => {
    const active: ActiveModel = {kind: 'remote', providerId: provider.id, model: 'x/activo'};
    const {tree} = await mountModels(makeLlm({activeModel: active}));
    const text = textOf(tree);
    expect(text).toContain('x/activo');
    expect(text).toContain('ACTIVO');
  });

  it('con un remoto activo no lee la memoria del proceso', async () => {
    const llm = makeLlm({
      activeModel: {kind: 'remote', providerId: provider.id, model: 'm'},
    });
    await mountModels(llm);
    expect(llm.refreshProcessMemory).not.toHaveBeenCalled();
  });

  it('sin conversación, elegir un remoto es inmediato', async () => {
    setFavorite(provider.id, 'm', true);
    const spy = jest.spyOn(Alert, 'alert');
    const llm = makeLlm();
    const {tree, onClose} = await mountModels(llm);
    await press(tree, 'remote-m');
    expect(spy).not.toHaveBeenCalled();
    expect(llm.selectRemoteModel).toHaveBeenCalledWith(provider.id, 'm');
    expect(onClose).toHaveBeenCalled();
  });

  it('con una conversación que no ha salido del dispositivo, pregunta antes', async () => {
    setFavorite(provider.id, 'm', true);
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({hasConversation: jest.fn(() => true)});
    const {tree} = await mountModels(llm);
    await press(tree, 'remote-m');

    expect(llm.selectRemoteModel).not.toHaveBeenCalled();
    const [title, body, buttons] = spy.mock.calls[0] as any;
    expect(title).toBe('la conversación saldría del dispositivo');
    expect(body).toContain('Con un modelo de openrouter');
    expect(buttons.map((b: any) => b.text)).toEqual([
      'cancelar',
      'empezar una nueva',
      'enviarla a openrouter',
    ]);

    // Empezar una nueva archiva la de ahora antes de cambiar.
    await ReactTestRenderer.act(async () => {
      buttons[1].onPress();
    });
    expect(llm.newConversation).toHaveBeenCalled();
    expect(llm.selectRemoteModel).toHaveBeenCalledWith(provider.id, 'm');
  });

  it('enviarla conserva la conversación', async () => {
    setFavorite(provider.id, 'm', true);
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({hasConversation: jest.fn(() => true)});
    const {tree} = await mountModels(llm);
    await press(tree, 'remote-m');
    const [, , buttons] = spy.mock.calls[0] as any;
    await ReactTestRenderer.act(async () => {
      buttons[2].onPress();
    });
    expect(llm.newConversation).not.toHaveBeenCalled();
    expect(llm.selectRemoteModel).toHaveBeenCalledWith(provider.id, 'm');
  });

  it('si la conversación ya salió, cambiar entre remotos no pregunta', async () => {
    setFavorite(provider.id, 'm', true);
    const spy = jest.spyOn(Alert, 'alert');
    const llm = makeLlm({
      hasConversation: jest.fn(() => true),
      conversationLeftDevice: true,
    });
    const {tree} = await mountModels(llm);
    await press(tree, 'remote-m');
    expect(spy).not.toHaveBeenCalled();
    expect(llm.selectRemoteModel).toHaveBeenCalled();
  });

  it('mantener pulsado un favorito lo quita', async () => {
    setFavorite(provider.id, 'm', true);
    const {tree} = await mountModels(makeLlm());
    await ReactTestRenderer.act(async () => {
      byId(tree, 'remote-m').props.onLongPress();
    });
    expect(loadFavorites()).toEqual([]);
    expect(has(tree, 'remote-m')).toBe(false);
  });

  it('una clave perdida se anuncia en su sección', async () => {
    upsertProvider({
      id: 'lost',
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      hasKey: true,
      createdAt: Date.now() + 5,
    });
    const {tree} = await mountModels(makeLlm());
    expect(textOf(tree)).toContain('clave perdida · vuelve a introducirla en ajustes');
  });
});

/* ─── Catálogo ─── */

describe('catálogo', () => {
  const MODELS = [
    {id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextLength: 1000000},
    {id: 'anthropic/claude-opus-4.1', name: 'Claude Opus 4.1'},
    {id: 'google/gemini-2.5-flash'},
  ];

  it('sin lista guardada la pide al entrar y la guarda', async () => {
    (listModels as jest.Mock).mockResolvedValueOnce(MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    expect(listModels).toHaveBeenCalledWith(
      {name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-v1-0123456789abcdef'},
    );
    expect(loadCatalog(provider.id)?.models).toHaveLength(3);
    expect(textOf(tree)).toContain('3 modelos');
    expect(has(tree, 'catalog-model-google/gemini-2.5-flash')).toBe(true);
  });

  it('con lista guardada no pide nada hasta que se actualiza', async () => {
    saveCatalog(provider.id, MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    expect(listModels).not.toHaveBeenCalled();

    (listModels as jest.Mock).mockResolvedValueOnce(MODELS.slice(0, 1));
    await press(tree, 'catalog-refresh');
    expect(listModels).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain('1 modelos');
  });

  it('busca por id y por nombre', async () => {
    saveCatalog(provider.id, MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    await ReactTestRenderer.act(async () => {
      byId(tree, 'catalog-search').props.onChangeText('OPUS');
    });
    expect(has(tree, 'catalog-model-anthropic/claude-opus-4.1')).toBe(true);
    expect(has(tree, 'catalog-model-anthropic/claude-sonnet-4.5')).toBe(false);

    await ReactTestRenderer.act(async () => {
      byId(tree, 'catalog-search').props.onChangeText('gemini');
    });
    expect(has(tree, 'catalog-model-google/gemini-2.5-flash')).toBe(true);
  });

  it('la estrella marca y desmarca favoritos', async () => {
    saveCatalog(provider.id, MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    await press(tree, 'star-anthropic/claude-opus-4.1');
    expect(loadFavorites()).toEqual([
      {providerId: provider.id, modelId: 'anthropic/claude-opus-4.1'},
    ]);
    expect(textOf(tree)).toContain('★');
    await press(tree, 'star-anthropic/claude-opus-4.1');
    expect(loadFavorites()).toEqual([]);
  });

  it('elegir uno lo activa y vuelve a la conversación', async () => {
    saveCatalog(provider.id, MODELS);
    const llm = makeLlm();
    const {tree, onPicked} = await mountCatalog(llm, provider.id);
    await press(tree, 'catalog-model-anthropic/claude-opus-4.1');
    expect(llm.selectRemoteModel).toHaveBeenCalledWith(provider.id, 'anthropic/claude-opus-4.1');
    expect(onPicked).toHaveBeenCalled();
    // Elegir no marca como favorito: eso es la estrella.
    expect(loadFavorites()).toEqual([]);
  });

  it('también aquí pregunta si la conversación no ha salido', async () => {
    saveCatalog(provider.id, MODELS);
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm({hasConversation: jest.fn(() => true)});
    const {tree, onPicked} = await mountCatalog(llm, provider.id);
    await press(tree, 'catalog-model-anthropic/claude-opus-4.1');
    expect(spy).toHaveBeenCalled();
    expect(llm.selectRemoteModel).not.toHaveBeenCalled();
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('sin /models, el id se escribe a mano y queda en favoritos', async () => {
    (listModels as jest.Mock).mockRejectedValueOnce(
      new ProviderError('notFound', 'openrouter no encuentra la lista de modelos (404)'),
    );
    const llm = makeLlm();
    const {tree, onPicked} = await mountCatalog(llm, provider.id);
    expect(has(tree, 'catalog-error')).toBe(true);
    expect(textOf(tree)).toContain('puedes escribir el id del modelo a mano');
    expect(textOf(tree)).not.toContain('la lista está vacía');

    await ReactTestRenderer.act(async () => {
      byId(tree, 'catalog-search').props.onChangeText('  qwen3:8b ');
    });
    await press(tree, 'catalog-manual');
    expect(llm.selectRemoteModel).toHaveBeenCalledWith(provider.id, 'qwen3:8b');
    expect(loadFavorites()).toEqual([{providerId: provider.id, modelId: 'qwen3:8b'}]);
    expect(onPicked).toHaveBeenCalled();
  });

  it('una búsqueda con espacios no se ofrece como id: un id no los lleva', async () => {
    saveCatalog(provider.id, MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    await ReactTestRenderer.act(async () => {
      byId(tree, 'catalog-search').props.onChangeText('sonnet 4.5');
    });
    expect(has(tree, 'catalog-model-anthropic/claude-sonnet-4.5')).toBe(true);
    expect(has(tree, 'catalog-manual')).toBe(false);
  });

  it('un id que ya está en la lista no se ofrece como manual', async () => {
    saveCatalog(provider.id, MODELS);
    const {tree} = await mountCatalog(makeLlm(), provider.id);
    await ReactTestRenderer.act(async () => {
      byId(tree, 'catalog-search').props.onChangeText('google/gemini-2.5-flash');
    });
    expect(has(tree, 'catalog-manual')).toBe(false);
  });
});

/* ─── Ajustes ─── */

describe('ajustes con un remoto activo', () => {
  async function mountSettings(llm: UseLlamaModel) {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <Settings llm={llm} onClose={() => {}} onOpenProvider={() => {}} />,
      );
    });
    mounted.push(tree);
    return tree;
  }

  it('dice que los parámetros del motor local no le aplican', async () => {
    const tree = await mountSettings(
      makeLlm({activeModel: {kind: 'remote', providerId: provider.id, model: 'm'}}),
    );
    expect(textOf(tree)).toContain('MOTOR LOCAL · .GGUF · .LITERTLM');
    expect(has(tree, 'local-only-note')).toBe(true);
  });

  it('con un .gguf no hay nota', async () => {
    const tree = await mountSettings(
      makeLlm({activeModel: {kind: 'local', path: '/m.gguf', name: 'm.gguf', sizeBytes: 1}}),
    );
    expect(has(tree, 'local-only-note')).toBe(false);
  });
});
