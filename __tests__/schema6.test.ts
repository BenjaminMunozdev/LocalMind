/**
 * Esquema 6: el modelo activo en una clave, proveedores remotos, favoritos,
 * catálogo y la etiqueta de proveedor en el historial.
 *
 * @format
 */

import type * as StorageOnly from '../src/lib/storage';
import type * as ChatsModule from '../src/lib/chats';

/** Ajustes, modelos y chats juntos: las pruebas los recorren a la vez. */
type StorageModule = typeof StorageOnly & typeof ChatsModule;
import type {StoredProvider} from '../src/lib/storage';
import type {StoredBlock, StoredMessage} from '../src/lib/chats';

/** Carga storage.ts en un registro limpio, simulando un arranque de la app. */
function bootApp(): StorageModule {
  let mod!: StorageModule;
  jest.isolateModules(() => {
    mod = {...require('../src/lib/storage'), ...require('../src/lib/chats')};
  });
  return mod;
}

function rawStore() {
  const {createMMKV} = require('react-native-mmkv');
  return createMMKV({id: 'localmind'});
}

const block = (id: string, text: string): StoredBlock => ({id, kind: 'user', text});
const messages: StoredMessage[] = [{role: 'user', content: 'hola'}];

const provider = (over: Partial<StoredProvider> = {}): StoredProvider => ({
  id: 'p1',
  name: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  hasKey: true,
  createdAt: 1000,
  ...over,
});

beforeEach(() => {
  rawStore().clearAll();
});

describe('migración a 6', () => {
  it.each([4, 5])('desde la %i junta las tres claves del modelo en una', version => {
    const store = rawStore();
    store.set('schemaVersion', version);
    store.set('model.path', '/docs/models/qwen.1a.gguf');
    store.set('model.name', 'qwen.gguf');
    store.set('model.sizeBytes', 4096);

    const s = bootApp();
    expect(s.loadActiveModel()).toEqual({
      kind: 'local',
      path: '/docs/models/qwen.1a.gguf',
      name: 'qwen.gguf',
      sizeBytes: 4096,
    });
    expect(s.loadModelRef()).toEqual({
      path: '/docs/models/qwen.1a.gguf',
      name: 'qwen.gguf',
      sizeBytes: 4096,
    });
    const after = rawStore();
    expect(after.getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
    expect(after.contains('model.path')).toBe(false);
    expect(after.contains('model.name')).toBe(false);
    expect(after.contains('model.sizeBytes')).toBe(false);
  });

  it('desde la 3 adopta la conversación y además el modelo', () => {
    const store = rawStore();
    store.set('schemaVersion', 3);
    store.set('chat.state', JSON.stringify({blocks: [block('u-1', 'vieja')], messages}));
    store.set('model.path', '/m.gguf');
    store.set('model.name', 'm.gguf');

    const s = bootApp();
    expect(s.loadIndex().sessions[0]).toMatchObject({title: 'vieja', model: 'm.gguf'});
    expect(s.loadModelRef()).toEqual({path: '/m.gguf', name: 'm.gguf', sizeBytes: 0});
  });

  it('conserva el historial de la 5 tal cual: sin etiqueta, una conversación es local', () => {
    const first = bootApp();
    first.saveChatState([block('u-1', 'de la 5')], messages, 'qwen.gguf');
    rawStore().set('schemaVersion', 5);

    const s = bootApp();
    const [meta] = s.loadIndex().sessions;
    expect(meta.model).toBe('qwen.gguf');
    expect(meta.provider).toBeUndefined();
    expect(meta.leftDevice).toBeUndefined();
  });
});

describe('modelo activo', () => {
  it('guarda uno remoto y la referencia local lo ignora', () => {
    const s = bootApp();
    s.saveActiveModel({kind: 'remote', providerId: 'p1', model: 'anthropic/claude-sonnet-4.5'});
    expect(bootApp().loadActiveModel()).toEqual({
      kind: 'remote',
      providerId: 'p1',
      model: 'anthropic/claude-sonnet-4.5',
    });
    expect(s.loadModelRef()).toBeNull();
  });

  it('soltar el .gguf no borra un remoto activo', () => {
    const s = bootApp();
    s.saveActiveModel({kind: 'remote', providerId: 'p1', model: 'm'});
    s.clearModelRef();
    expect(s.loadActiveModel()).not.toBeNull();

    s.saveModelRef({path: '/a.gguf', name: 'a.gguf', sizeBytes: 1});
    s.clearModelRef();
    expect(s.loadActiveModel()).toBeNull();
  });

  it('un JSON roto o con otra forma no es un modelo activo', () => {
    const s = bootApp();
    rawStore().set('model.active', '{roto');
    expect(s.loadActiveModel()).toBeNull();
    rawStore().set('model.active', JSON.stringify({kind: 'remote', providerId: 'p1'}));
    expect(s.loadActiveModel()).toBeNull();
    rawStore().set('model.active', JSON.stringify({kind: 'local', path: '', name: 'x', sizeBytes: 0}));
    expect(s.loadActiveModel()).toBeNull();
  });
});

describe('proveedores', () => {
  it('se guardan sin clave, en orden de creación, y se sustituyen por id', () => {
    const s = bootApp();
    s.upsertProvider(provider({id: 'b', name: 'groq', createdAt: 2000}));
    s.upsertProvider(provider({id: 'a', createdAt: 1000}));
    s.upsertProvider(provider({id: 'b', name: 'groq2', createdAt: 2000}));

    expect(bootApp().loadProviders().map(p => [p.id, p.name])).toEqual([
      ['a', 'openrouter'],
      ['b', 'groq2'],
    ]);
    // En MMKV no hay ni rastro de nada que parezca una clave.
    const raw = rawStore().getString('remote.providers')!;
    expect(raw).not.toMatch(/key"\s*:\s*"/i);
  });

  it('borrar uno se lleva sus favoritos, su catálogo y el activo si era suyo', () => {
    const s = bootApp();
    s.upsertProvider(provider({id: 'p1'}));
    s.upsertProvider(provider({id: 'p2', name: 'groq'}));
    s.setFavorite('p1', 'm1', true);
    s.setFavorite('p2', 'm2', true);
    s.saveCatalog('p1', [{id: 'm1'}]);
    s.saveCatalog('p2', [{id: 'm2'}]);
    s.saveActiveModel({kind: 'remote', providerId: 'p1', model: 'm1'});

    s.removeProvider('p1');

    expect(s.loadProviders().map(p => p.id)).toEqual(['p2']);
    expect(s.loadFavorites()).toEqual([{providerId: 'p2', modelId: 'm2'}]);
    expect(s.loadCatalog('p1')).toBeNull();
    expect(s.loadCatalog('p2')?.models).toEqual([{id: 'm2'}]);
    expect(s.loadActiveModel()).toBeNull();
  });

  it('borrar otro proveedor no toca el activo', () => {
    const s = bootApp();
    s.upsertProvider(provider({id: 'p1'}));
    s.saveActiveModel({kind: 'remote', providerId: 'p2', model: 'm'});
    s.removeProvider('p1');
    expect(s.loadActiveModel()).toEqual({kind: 'remote', providerId: 'p2', model: 'm'});
  });

  it('una entrada malformada se descarta sin tirar las demás', () => {
    // Sin versión, un almacén con datos es de un esquema desconocido y se
    // tira entero: aquí se prueba otra cosa.
    rawStore().set('schemaVersion', 6);
    rawStore().set(
      'remote.providers',
      JSON.stringify([provider(), {id: 'x', name: 'roto'}]),
    );
    expect(bootApp().loadProviders().map(p => p.id)).toEqual(['p1']);
  });
});

describe('favoritos y catálogo', () => {
  it('marcar y desmarcar, sin duplicados', () => {
    const s = bootApp();
    s.setFavorite('p1', 'a', true);
    s.setFavorite('p1', 'b', true);
    s.setFavorite('p1', 'a', true);
    expect(s.loadFavorites()).toEqual([
      {providerId: 'p1', modelId: 'b'},
      {providerId: 'p1', modelId: 'a'},
    ]);
    s.setFavorite('p1', 'b', false);
    expect(s.loadFavorites()).toEqual([{providerId: 'p1', modelId: 'a'}]);
  });

  it('el catálogo guarda solo id, nombre y ventana, con tope', () => {
    const s = bootApp();
    const many = Array.from({length: s.MAX_CATALOG_MODELS + 5}, (_, i) => ({
      id: `m${i}`,
      name: i === 0 ? 'Modelo cero' : undefined,
      contextLength: i === 0 ? 8192 : undefined,
      pricing: {prompt: '0.1'},
    }));
    s.saveCatalog('p1', many);
    const cached = s.loadCatalog('p1')!;
    expect(cached.models).toHaveLength(s.MAX_CATALOG_MODELS);
    expect(cached.models[0]).toEqual({id: 'm0', name: 'Modelo cero', contextLength: 8192});
    expect(cached.models[1]).toEqual({id: 'm1'});
    expect(typeof cached.fetchedAt).toBe('number');

    s.clearCatalog('p1');
    expect(s.loadCatalog('p1')).toBeNull();
  });
});

describe('etiqueta de proveedor en el historial', () => {
  it('guarda el proveedor con el modelo y lo quita al volver a uno local', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'hola')], messages, 'claude-sonnet-4.5', {
      provider: {id: 'p1', name: 'openrouter'},
      leftDevice: true,
    });
    let [meta] = s.loadIndex().sessions;
    expect(meta).toMatchObject({
      model: 'claude-sonnet-4.5',
      provider: {id: 'p1', name: 'openrouter'},
      leftDevice: true,
    });

    s.saveChatState([block('u-1', 'hola')], messages, 'qwen.gguf');
    [meta] = s.loadIndex().sessions;
    expect(meta.model).toBe('qwen.gguf');
    expect(meta.provider).toBeUndefined();
    // Lo que ya salió no vuelve: la marca se queda.
    expect(meta.leftDevice).toBe(true);
  });

  it('una etiqueta malformada se descarta sin perder la conversación', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'hola')], messages, 'm');
    const index = JSON.parse(rawStore().getString('chat.index')!);
    index.sessions[0].provider = {id: 3};
    index.sessions[0].leftDevice = 'sí';
    rawStore().set('chat.index', JSON.stringify(index));

    const [meta] = bootApp().loadIndex().sessions;
    expect(meta.title).toBe('hola');
    expect(meta.provider).toBeUndefined();
    expect(meta.leftDevice).toBeUndefined();
  });
});
