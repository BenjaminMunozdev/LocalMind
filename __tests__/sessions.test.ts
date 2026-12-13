/**
 * Historial: varias conversaciones sobre MMKV.
 *
 * Lo que se prueba aquí es lo que no se ve hasta que duele: que el índice y
 * el contenido no se desincronicen, que los topes descarten siempre lo más
 * antiguo y lleven la cuenta, y que la conversación única de los esquemas
 * anteriores no se pierda al migrar.
 *
 * @format
 */

import type * as StorageOnly from '../src/lib/storage';
import type * as ChatsModule from '../src/lib/chats';

/** Ajustes, modelos y chats juntos: las pruebas los recorren a la vez. */
type StorageModule = typeof StorageOnly & typeof ChatsModule;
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

describe('historial · varias conversaciones', () => {
  it('cada una vive en su clave y el índice las resume', () => {
    const s = bootApp();

    s.saveChatState([block('u-1', 'primera')], messages, 'qwen.gguf');
    const first = s.currentSessionId();
    s.startNewSession();
    s.saveChatState([block('u-2', 'segunda')], messages, 'phi.gguf');
    const second = s.currentSessionId();

    expect(first).not.toBe(second);
    const index = s.loadIndex();
    expect(index.sessions.map(m => m.title)).toEqual(['segunda', 'primera']);
    expect(index.sessions[0].model).toBe('phi.gguf');
    expect(index.sessions[1].blocks).toBe(1);

    // La abierta es la segunda; la primera sigue entera en su clave.
    expect(s.loadChatState()!.blocks[0].text).toBe('segunda');
    expect(s.loadSession(first)!.blocks[0].text).toBe('primera');
  });

  it('una conversación vacía no entra en el índice', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'algo')], messages);
    s.startNewSession();
    // Lo que persiste la pantalla nada más abrir: sin bloques y con el
    // system prompt como único mensaje.
    s.saveChatState([], [{role: 'system', content: 'eres un asistente'}]);

    expect(s.loadIndex().sessions).toHaveLength(1);
  });

  it('los avisos del sistema solos no son una conversación', () => {
    const s = bootApp();
    s.saveChatState([{id: 's-1', kind: 'system', level: 'info', text: 'modelo cargado · qwen.gguf'}], []);
    expect(s.loadIndex().sessions).toHaveLength(0);

    // En cuanto hay un turno, se guarda con sus avisos.
    s.saveChatState(
      [{id: 's-1', kind: 'system', level: 'info', text: 'modelo cargado · qwen.gguf'}, block('u-1', 'hola')],
      messages,
    );
    expect(s.loadIndex().sessions).toHaveLength(1);
    expect(s.loadChatState()!.blocks).toHaveLength(2);
  });

  it('abrir una antigua la deja como la conversación en curso', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'primera')], messages);
    const first = s.currentSessionId();
    s.startNewSession();
    s.saveChatState([block('u-2', 'segunda')], messages);

    const opened = s.openSession(first);
    expect(opened!.blocks[0].text).toBe('primera');
    expect(s.currentSessionId()).toBe(first);
    // Y sobrevive a un reinicio: la abierta es la que se restaura.
    expect(bootApp().loadChatState()!.blocks[0].text).toBe('primera');
  });

  it('borrar la abierta deja una en blanco, no un hueco', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'única')], messages);
    const id = s.currentSessionId();

    const index = s.deleteSession(id);
    expect(index.sessions).toHaveLength(0);
    expect(s.currentSessionId()).not.toBe(id);
    expect(s.loadChatState()).toBeNull();
  });

  it('el título sale del primer turno del usuario, recortado', () => {
    const s = bootApp();
    const largo = 'explícame por qué este bucle se come la memoria del proceso entero';
    s.saveChatState([block('u-1', largo)], messages);

    const {title} = s.loadIndex().sessions[0];
    expect(title.length).toBeLessThanOrEqual(s.MAX_TITLE_CHARS + 1);
    expect(title.startsWith('explícame por qué')).toBe(true);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('historial · al abrir la app', () => {
  it('empieza una conversación nueva y la anterior queda en el historial', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'ayer')], messages);
    const before = s.currentSessionId();

    const app = bootApp();
    app.startLaunchSession();
    expect(app.currentSessionId()).not.toBe(before);
    expect(app.loadChatState()).toBeNull();
    expect(app.loadIndex().sessions.map(m => m.id)).toEqual([before]);
  });

  it('si Android la cerró a mitad de una respuesta, reabre esa conversación', () => {
    const s = bootApp();
    s.saveChatState(
      [block('u-1', 'cuéntame'), {id: 'partial-text', kind: 'text', text: 'Había una', partial: true}],
      messages,
    );
    const before = s.currentSessionId();

    const app = bootApp();
    app.startLaunchSession();
    expect(app.currentSessionId()).toBe(before);
    expect(app.loadChatState()!.blocks).toHaveLength(2);
  });
});

describe('historial · favoritos', () => {
  it('marcar y desmarcar se guarda, y seguir escribiendo no lo pierde', () => {
    const s = bootApp();
    s.saveChatState([block('u-1', 'receta')], messages);
    const id = s.currentSessionId();
    const updatedAt = s.loadIndex().sessions[0].updatedAt;

    s.setSessionFavorite(id, true);
    expect(bootApp().loadIndex().sessions[0].favorite).toBe(true);
    // Marcar no es usarla: no sube en el historial.
    expect(s.loadIndex().sessions[0].updatedAt).toBe(updatedAt);

    s.saveChatState([block('u-1', 'receta'), block('u-2', 'y otra')], messages);
    expect(s.loadIndex().sessions[0].favorite).toBe(true);

    s.setSessionFavorite(id, false);
    expect('favorite' in bootApp().loadIndex().sessions[0]).toBe(false);
  });

  it('el tope del historial nunca descarta una favorita', () => {
    const s = bootApp();
    s.saveChatState([block('u-0', 'la primera, favorita')], messages);
    s.setSessionFavorite(s.currentSessionId(), true);
    for (let i = 1; i < s.MAX_SESSIONS + 5; i++) {
      s.startNewSession();
      s.saveChatState([block(`u-${i}`, `charla ${i}`)], messages);
    }

    const titles = s.loadIndex().sessions.map(m => m.title);
    expect(titles).toContain('la primera, favorita');
    expect(titles).not.toContain('charla 1');
    expect(titles).toHaveLength(s.MAX_SESSIONS);
  });
});

describe('historial · imágenes en uso', () => {
  it('junta las imágenes de todas las conversaciones guardadas', () => {
    const s = bootApp();
    s.saveChatState([{...block('u-1', 'mira'), images: ['/d/images/1.jpg']}], messages);
    s.startNewSession();
    s.saveChatState([{...block('u-2', 'y esta'), images: ['/d/images/2.png']}], messages);

    expect([...s.imagesInUse()!].sort()).toEqual(['/d/images/1.jpg', '/d/images/2.png']);
  });

  it('una conversación borrada deja de usar sus imágenes', () => {
    const s = bootApp();
    s.saveChatState([{...block('u-1', 'mira'), images: ['/d/images/1.jpg']}], messages);
    s.deleteSession(s.currentSessionId());

    expect(s.imagesInUse()!.size).toBe(0);
  });
});

describe('historial · topes', () => {
  it('descarta las más antiguas al pasarse de conversaciones', () => {
    const s = bootApp();
    for (let i = 0; i < s.MAX_SESSIONS + 5; i++) {
      s.startNewSession();
      s.saveChatState([block(`u-${i}`, `charla ${i}`)], messages);
    }

    const index = s.loadIndex();
    expect(index.sessions).toHaveLength(s.MAX_SESSIONS);
    expect(index.dropped).toBe(5);
    expect(index.droppedAt).not.toBeNull();
    // La última escrita sigue estando; las primeras, no.
    expect(index.sessions[0].title).toBe(`charla ${s.MAX_SESSIONS + 4}`);
    expect(index.sessions.some(m => m.title === 'charla 0')).toBe(false);
  });

  it('el presupuesto en bytes muerde antes que el número', () => {
    const s = bootApp();
    // Conversaciones de ~200 KB: en 2 MB caben diez, no veinte.
    for (let i = 0; i < 12; i++) {
      s.startNewSession();
      s.saveChatState([block(`u-${i}`, 'x'.repeat(200 * 1024))], messages);
    }

    const index = s.loadIndex();
    expect(index.sessions.length).toBeLessThan(s.MAX_SESSIONS);
    const total = index.sessions.reduce((sum, m) => sum + m.bytes, 0);
    expect(total).toBeLessThanOrEqual(s.MAX_TOTAL_BYTES);
    expect(index.dropped).toBeGreaterThan(0);
  });

  it('lo descartado se borra de verdad, no solo del índice', () => {
    const s = bootApp();
    s.startNewSession();
    s.saveChatState([block('u-0', 'la primera')], messages);
    const victim = s.currentSessionId();

    for (let i = 0; i < s.MAX_SESSIONS + 1; i++) {
      s.startNewSession();
      s.saveChatState([block(`u-${i}`, `charla ${i}`)], messages);
    }

    expect(s.loadSession(victim)).toBeNull();
    expect(rawStore().contains(`chat.session.${victim}`)).toBe(false);
  });
});

describe('historial · migración desde la conversación única', () => {
  it('adopta chat.state como primera conversación sin perder nada', () => {
    const store = rawStore();
    store.set('schemaVersion', 3);
    store.set(
      'chat.state',
      JSON.stringify({blocks: [block('u-1', 'lo de antes')], messages}),
    );
    store.set('chat.updatedAt', 1_700_000_000_000);
    store.set('model.name', 'qwen.gguf');

    const s = bootApp();
    const restored = s.loadChatState()!;
    expect(restored.blocks[0].text).toBe('lo de antes');
    expect(restored.messages).toHaveLength(2);

    const index = s.loadIndex();
    expect(index.sessions).toHaveLength(1);
    expect(index.sessions[0].title).toBe('lo de antes');
    expect(index.sessions[0].model).toBe('qwen.gguf');
    expect(index.sessions[0].updatedAt).toBe(1_700_000_000_000);

    expect(rawStore().contains('chat.state')).toBe(false);
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });

  it('de la 4 a la 5 no se pierde el historial: solo se añade un ajuste', () => {
    const first = bootApp();
    first.saveChatState([block('u-1', 'lo de la 4')], messages, 'qwen.gguf');
    // Se vuelve a la versión anterior, como si la app fuera la de antes.
    rawStore().set('schemaVersion', 4);

    const s = bootApp();
    expect(s.loadIndex().sessions).toHaveLength(1);
    expect(s.loadChatState()!.blocks[0].text).toBe('lo de la 4');
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });

  it('sin chat.state guardado, migrar no inventa conversaciones', () => {
    const store = rawStore();
    store.set('schemaVersion', 2);
    store.set('model.name', 'qwen.gguf');

    const s = bootApp();
    expect(s.loadIndex().sessions).toHaveLength(0);
    expect(s.loadModelRef()).toBeNull(); // sin path no hay referencia válida
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });
});
