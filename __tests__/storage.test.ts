/**
 * @format
 */

import type * as StorageModule from '../src/lib/storage';
import type {StoredBlock, StoredMessage} from '../src/lib/storage';

/**
 * Carga storage.ts en un registro de módulos limpio, simulando un arranque
 * de la app. El almacén MMKV mockeado vive en globalThis, así que sobrevive.
 */
function bootApp(): typeof StorageModule {
  let mod!: typeof StorageModule;
  jest.isolateModules(() => {
    mod = require('../src/lib/storage');
  });
  return mod;
}

/** Acceso directo al almacén, para simular datos corruptos o de otra versión. */
function rawStore() {
  const {createMMKV} = require('react-native-mmkv');
  return createMMKV({id: 'localmind'});
}

const block = (id: string, text: string): StoredBlock => ({
  id,
  kind: 'user',
  text,
});

const messages: StoredMessage[] = [
  {role: 'user', content: 'hola'},
  {role: 'assistant', content: 'qué tal'},
];

beforeEach(() => {
  rawStore().clearAll();
});

describe('storage · arranque limpio', () => {
  it('sin nada guardado devuelve null y no lanza', () => {
    const s = bootApp();
    expect(s.loadChatState()).toBeNull();
    expect(s.loadModelRef()).toBeNull();
  });

  it('deja sembrada la versión de esquema en el primer acceso', () => {
    const s = bootApp();
    s.loadChatState();
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });
});

describe('storage · chat', () => {
  it('sobrevive a un reinicio de la app', () => {
    bootApp().saveChatState([block('u-1', 'hola')], messages);

    const restored = bootApp().loadChatState();
    expect(restored).not.toBeNull();
    expect(restored!.blocks).toHaveLength(1);
    expect(restored!.blocks[0].text).toBe('hola');
    expect(restored!.messages).toEqual(messages);
  });

  it('no persiste el system prompt', () => {
    bootApp().saveChatState(
      [block('u-1', 'hola')],
      [{role: 'system', content: 'PROMPT DEL SISTEMA'}, ...messages],
    );

    const restored = bootApp().loadChatState()!;
    expect(restored.messages.some(m => m.role === 'system')).toBe(false);
    expect(restored.messages).toEqual(messages);
  });

  it('descarta bloques inválidos en vez de propagarlos a la UI', () => {
    rawStore().set(
      'schemaVersion',
      1,
    );
    rawStore().set(
      'chat.state',
      JSON.stringify({
        blocks: [
          block('u-1', 'válido'),
          {id: 'x', kind: 'inventado', text: 'no'},
          // Un bloque de sistema sin `level` rompería el renderizador.
          {id: 'y', kind: 'system', text: 'sin level'},
        ],
        messages: [{role: 'user', content: 'ok'}, {role: 'nope', content: 'x'}],
      }),
    );

    const restored = bootApp().loadChatState()!;
    expect(restored.blocks).toHaveLength(1);
    expect(restored.blocks[0].id).toBe('u-1');
    expect(restored.messages).toHaveLength(1);
  });

  it('con JSON corrupto devuelve null sin lanzar', () => {
    rawStore().set('schemaVersion', 1);
    rawStore().set('chat.state', '{esto no es json');

    const s = bootApp();
    expect(() => s.loadChatState()).not.toThrow();
    expect(s.loadChatState()).toBeNull();
  });
});

describe('storage · topes', () => {
  it('recorta a MAX_BLOCKS conservando los más recientes', () => {
    const s = bootApp();
    const many = Array.from({length: s.MAX_BLOCKS + 50}, (_, i) =>
      block(`u-${i}`, `msg ${i}`),
    );

    const kept = s.saveChatState(many, messages);
    expect(kept).toHaveLength(s.MAX_BLOCKS);
    expect(kept[kept.length - 1].text).toBe(`msg ${many.length - 1}`);

    const restored = bootApp().loadChatState()!;
    expect(restored.blocks).toHaveLength(s.MAX_BLOCKS);
  });

  it('recorta por bytes cuando pocos bloques ya exceden el presupuesto', () => {
    const s = bootApp();
    // 20 bloques de 32 KB: por número cabrían, por bytes no.
    const heavy = Array.from({length: 20}, (_, i) =>
      block(`u-${i}`, 'x'.repeat(32 * 1024)),
    );

    const kept = s.saveChatState(heavy, messages);

    expect(kept.length).toBeLessThan(heavy.length);
    const stored = rawStore().getString('chat.state')!;
    expect(stored.length).toBeLessThanOrEqual(s.MAX_STATE_BYTES);
    // Se conservan los últimos, no los primeros.
    expect(kept[kept.length - 1].id).toBe('u-19');
  });

  it('cuenta bytes UTF-8, no unidades UTF-16', () => {
    const s = bootApp();
    // Acentuado: 2 bytes por carácter. 200 bloques de 2 KB de texto = ~400 KB
    // en bytes reales aunque solo sean ~200 K caracteres.
    const accented = Array.from({length: 200}, (_, i) =>
      block(`u-${i}`, 'á'.repeat(2 * 1024)),
    );

    const kept = s.saveChatState(accented, messages);
    expect(kept.length).toBeLessThan(200);
  });
});

describe('storage · modelo', () => {
  it('guarda y recupera la referencia del modelo', () => {
    bootApp().saveModelRef({
      path: '/data/user/0/com.localmind/files/models/m.gguf',
      name: 'm.gguf',
      sizeBytes: 4096,
    });

    const ref = bootApp().loadModelRef()!;
    expect(ref.name).toBe('m.gguf');
    expect(ref.sizeBytes).toBe(4096);
  });

  it('clearModelRef no toca el chat', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'hola')], messages);
    s.saveModelRef({path: '/p/m.gguf', name: 'm.gguf', sizeBytes: 1});

    s.clearModelRef();

    expect(s.loadModelRef()).toBeNull();
    expect(s.loadChatState()!.blocks).toHaveLength(1);
  });
});

describe('storage · migración', () => {
  it('descarta los datos de una versión de esquema desconocida', () => {
    const store = rawStore();
    store.set('schemaVersion', 99);
    store.set('chat.state', JSON.stringify({blocks: [], messages: []}));
    store.set('model.name', 'viejo.gguf');
    store.set('model.path', '/ruta/vieja.gguf');

    const s = bootApp();
    expect(s.loadModelRef()).toBeNull();
    expect(s.loadChatState()).toBeNull();
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });

  it('limpia datos preexistentes sin marca de versión', () => {
    const store = rawStore();
    store.set('model.name', 'huerfano.gguf');
    store.set('model.path', '/ruta/huerfano.gguf');

    const s = bootApp();
    expect(s.loadModelRef()).toBeNull();
  });
});
