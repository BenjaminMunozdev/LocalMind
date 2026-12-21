/**
 * @format
 */

import type * as StorageOnly from '../src/lib/storage';
import type * as ChatsModule from '../src/lib/chats';

/** Ajustes, modelos y chats juntos: las pruebas los recorren a la vez. */
type StorageModule = typeof StorageOnly & typeof ChatsModule;
import type {StoredBlock, StoredMessage} from '../src/lib/chats';

/**
 * Carga storage.ts en un registro de módulos limpio, simulando un arranque
 * de la app. El almacén MMKV mockeado vive en globalThis, así que sobrevive.
 */
function bootApp(): StorageModule {
  let mod!: StorageModule;
  jest.isolateModules(() => {
    mod = {...require('../src/lib/storage'), ...require('../src/lib/chats')};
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
    const current = rawStore().getString('chat.current')!;
    const stored = rawStore().getString(`chat.session.${current}`)!;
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

describe('storage · migración desde la versión 1', () => {
  it('conserva chat y modelo, y siembra los ajustes por defecto', () => {
    const store = rawStore();
    store.set('schemaVersion', 1);
    store.set(
      'chat.state',
      JSON.stringify({blocks: [block('u-1', 'hola')], messages}),
    );
    store.set('model.name', 'qwen.gguf');
    store.set('model.path', '/models/qwen.gguf');
    store.set('model.sizeBytes', 42);

    const s = bootApp();
    const defaults: StorageOnly.Settings = {
      temperature: 0.7,
      contextTokens: null,
      systemPrompt: 'por defecto',
      enableThinking: false,
      keepAlive: true,
    };

    expect(s.loadModelRef()).toEqual({
      path: '/models/qwen.gguf',
      name: 'qwen.gguf',
      sizeBytes: 42,
    });
    expect(s.loadChatState()!.blocks).toHaveLength(1);
    expect(s.loadSettings(defaults)).toEqual(defaults);
    expect(rawStore().getNumber('schemaVersion')).toBe(s.SCHEMA_VERSION);
  });
});

describe('storage · ajustes', () => {
  const defaults: StorageOnly.Settings = {
    temperature: 0.7,
    contextTokens: null,
    systemPrompt: 'por defecto',
    enableThinking: false,
    keepAlive: true,
  };

  it('sin nada guardado devuelve los valores del llamante', () => {
    expect(bootApp().loadSettings(defaults)).toEqual(defaults);
  });

  it('sobrevive a un reinicio de la app', () => {
    bootApp().saveSettings({
      temperature: 1.2,
      contextTokens: 8192,
      systemPrompt: 'seco y en español',
      enableThinking: true,
      keepAlive: false,
    });

    expect(bootApp().loadSettings(defaults)).toEqual({
      temperature: 1.2,
      contextTokens: 8192,
      systemPrompt: 'seco y en español',
      enableThinking: true,
      keepAlive: false,
    });
  });

  it('el prompt de fábrica anterior, guardado tal cual, pasa al actual', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set(
      'settings.systemPrompt',
      'Eres un asistente de IA. Si el usuario pregunta por eventos recientes, ' +
        'noticias, o información que desconoces, DEBES buscar en internet usando ' +
        'exactamente este formato: [BUSCAR:tu consulta]. El sistema pausará tu ' +
        'respuesta, realizará la búsqueda y te devolverá los resultados con el ' +
        'prefijo [RESULTADO WEB]. Usa esos resultados para continuar tu respuesta ' +
        'de forma natural.',
    );
    expect(bootApp().loadSettings(defaults).systemPrompt).toBe('por defecto');
  });

  it('el de fábrica de 301 tokens, guardado tal cual, pasa al actual', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set(
      'settings.systemPrompt',
      [
        'Eres LocalMind, un asistente que funciona en el teléfono del usuario. Hoy es {fecha}.',
        '',
        '# Búsqueda web',
        'Puedes buscar en internet. Nunca digas que no tienes acceso a internet ni que no puedes buscar.',
        '- Busca si el usuario te lo pide, o si la respuesta depende de datos actuales o que no sabes con certeza: noticias, precios, clima, resultados deportivos, lanzamientos recientes.',
        '- Lo que sabes puede estar desactualizado: si la pregunta dice "último", "actual", "hoy" o "reciente", busca.',
        '- No busques para saludar, conversar, escribir textos, hacer cálculos ni explicar conocimientos generales.',
        '- Para buscar, escribe solo el comando, sin nada antes: [BUSCAR:consulta corta]',
        '- Ejemplo: [BUSCAR:dólar hoy Chile]',
        '- La app te enviará los resultados en un mensaje aparte. No lo escribe el usuario. Con esos datos responde la pregunta original.',
        '- Si la búsqueda falla o no trae lo que buscabas, dilo en una frase y responde con lo que sepas, avisando que puede estar desactualizado.',
        '',
        '# Estilo',
        '- Responde en el idioma del usuario, de forma clara y directa.',
        '- Usa markdown simple.',
        '- La pantalla no muestra LaTeX: nunca uses $ ni \text. Escribe fórmulas con caracteres normales, como CO₂, H₂O o x².',
      ].join('\n'),
    );
    expect(bootApp().loadSettings(defaults).systemPrompt).toBe('por defecto');
  });

  it('el de fábrica que prohibía el LaTeX, guardado tal cual, pasa al actual', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set(
      'settings.systemPrompt',
      [
        'Eres LocalMind, un asistente en el teléfono del usuario. Hoy es {fecha}.',
        '',
        'Puedes buscar en internet; nunca digas que no puedes. Busca si el usuario lo pide o si la respuesta depende de datos actuales: noticias, precios, clima, resultados, o preguntas con "hoy", "último" o "actual". Lo que sabes puede estar desactualizado. No busques para conversar, escribir, calcular ni explicar temas generales.',
        'Para buscar, escribe solo: [BUSCAR:consulta corta]',
        'Los resultados llegan en un mensaje aparte; con ellos responde la pregunta original.',
        '',
        'Si no sabes algo o no estás seguro, dilo. No inventes datos, cifras, nombres, fechas ni citas. Con resultados de búsqueda, responde con lo que dicen.',
        '',
        'Responde en el idioma del usuario, claro y directo, con markdown simple. La pantalla no muestra LaTeX: nunca uses $ ni \\text. Escribe fórmulas con caracteres normales, como CO₂, H₂O o x².',
      ].join('\n'),
    );
    expect(bootApp().loadSettings(defaults).systemPrompt).toBe('por defecto');
  });

  it('el de fábrica de ahora pide markdown y LaTeX en vez de prohibirlos', () => {
    const {DEFAULT_SYSTEM_PROMPT} = require('../src/lib/prompt');
    expect(DEFAULT_SYSTEM_PROMPT).toContain('tablas');
    expect(DEFAULT_SYSTEM_PROMPT).toContain('$x^2$');
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain('nunca uses $');
  });

  it('uno editado a partir del anterior no se toca', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set('settings.systemPrompt', 'Eres un asistente de IA. Habla como pirata.');
    expect(bootApp().loadSettings(defaults).systemPrompt).toBe(
      'Eres un asistente de IA. Habla como pirata.',
    );
  });

  it('el prompt de fábrica no se guarda: un cambio de fábrica futuro llega', () => {
    const s = bootApp();
    s.saveSettings({...defaults, temperature: 1.1}, defaults.systemPrompt);
    expect(rawStore().contains('settings.systemPrompt')).toBe(false);
    expect(bootApp().loadSettings({...defaults, systemPrompt: 'de fábrica nuevo'}).systemPrompt).toBe(
      'de fábrica nuevo',
    );

    // Uno propio sí se guarda, y volver al de fábrica lo borra.
    s.saveSettings({...defaults, systemPrompt: 'propio'}, defaults.systemPrompt);
    expect(bootApp().loadSettings(defaults).systemPrompt).toBe('propio');
    s.saveSettings(defaults, defaults.systemPrompt);
    expect(rawStore().contains('settings.systemPrompt')).toBe(false);
  });

  it('volver a automático borra la clave en vez de guardar un cero', () => {
    const s = bootApp();
    s.saveSettings({...defaults, contextTokens: 16384});
    s.saveSettings({...defaults, contextTokens: null});

    expect(rawStore().contains('settings.contextTokens')).toBe(false);
    expect(bootApp().loadSettings(defaults).contextTokens).toBeNull();
  });

  it('ignora una ventana de contexto que no esté en la escalera', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set('settings.contextTokens', 3000);

    expect(bootApp().loadSettings(defaults).contextTokens).toBeNull();
  });

  it('recorta la temperatura al rango y al paso de 0.1', () => {
    const s = bootApp();
    expect(s.clampTemperature(-3, 0.7)).toBe(0);
    expect(s.clampTemperature(9, 0.7)).toBe(2);
    expect(s.clampTemperature(0.44, 0.7)).toBe(0.4);
    expect(s.clampTemperature(Number.NaN, 0.7)).toBe(0.7);
    expect(s.clampTemperature('caliente' as unknown, 0.7)).toBe(0.7);
  });

  it('una temperatura corrupta en disco cae al valor por defecto', () => {
    rawStore().set('schemaVersion', 2);
    rawStore().set('settings.temperature', Number.NaN);

    expect(bootApp().loadSettings(defaults).temperature).toBe(0.7);
  });

  it('recorta el system prompt al máximo de caracteres', () => {
    const long = 'a'.repeat(5000);
    bootApp().saveSettings({...defaults, systemPrompt: long});

    expect(bootApp().loadSettings(defaults).systemPrompt).toHaveLength(2048);
  });
});
