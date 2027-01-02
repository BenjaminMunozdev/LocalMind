/**
 * Mocks de módulos nativos.
 *
 * Todo lo que toca TurboModuleRegistry revienta fuera del binario nativo,
 * así que cada dependencia nativa se sustituye aquí antes de cargar los tests.
 */

// llama.rn trae su propio mock, que instala las funciones JSI en global
// y reexporta la implementación real de src/.
jest.mock('llama.rn', () => require('llama.rn/jest/mock'));

jest.mock('react-native-device-info', () =>
  require('react-native-device-info/jest/react-native-device-info-mock'),
);

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@react-native-documents/picker', () => ({
  __esModule: true,
  pick: jest.fn(),
  saveDocuments: jest.fn(async () => [{uri: 'content://guardado', name: null, error: null}]),
  isErrorWithCode: jest.fn(
    (e) => e != null && typeof e === 'object' && 'code' in e,
  ),
  errorCodes: {
    OPERATION_CANCELED: 'OPERATION_CANCELED',
    IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS',
    UNABLE_TO_OPEN_FILE_TYPE: 'UNABLE_TO_OPEN_FILE_TYPE',
    NULL_PRESENTER: 'NULL_PRESENTER',
  },
  types: {
    allFiles: '*/*',
    images: 'image/*',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pdf: 'application/pdf',
  },
}));

// El portapapeles es un TurboModule: getEnforcing revienta fuera del binario.
jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {
    setString: jest.fn(),
    getString: jest.fn(async () => ''),
  },
}));

// Módulo nativo propio: el servicio en primer plano y el wake lock. Se registra
// en la tabla de módulos nativos en vez de mockear `src/lib/lifecycle/keepAlive`, para
// que los tests recorran el envoltorio de verdad.
const {NativeModules} = require('react-native');
// Las pruebas leen la interfaz en español, el idioma en que se escribe.
NativeModules.I18nManager = {...NativeModules.I18nManager, localeIdentifier: 'es_CL'};
NativeModules.LocalMindKeepAlive = {
  start: jest.fn(),
  update: jest.fn(),
  stop: jest.fn(),
  holdCpu: jest.fn(),
  releaseCpu: jest.fn(),
};

// Memoria libre del sistema. Por defecto, la de un equipo holgado: los tests
// que quieren otra cosa la cambian con mockResolvedValue.
NativeModules.LocalMindMemory = {
  read: jest.fn(async () => ({
    availBytes: 16 * 1024 ** 3,
    totalBytes: 24 * 1024 ** 3,
    thresholdBytes: 512 * 1024 ** 2,
    lowMemory: false,
  })),
  // Por qué murió el proceso anterior: por defecto, sin registro.
  lastExit: jest.fn(async () => null),
  temperature: jest.fn(async () => 30),
};

// Barra de navegación del color del tema.
NativeModules.LocalMindSystemBars = {
  setNavigationBar: jest.fn(),
};

// Texto compartido desde otra app: de fábrica, ninguno.
NativeModules.LocalMindShare = {
  getInitialShare: jest.fn(async () => null),
};

// Imprimir o guardar como PDF con el diálogo de Android.
NativeModules.LocalMindPrint = {
  printHtml: jest.fn(async () => true),
};

// Descargas de modelos con el gestor de Android.
NativeModules.LocalMindDownloads = {
  enqueue: jest.fn(async () => '7'),
  probe: jest.fn(async () => 302),
  query: jest.fn(async () => ({status: 'running', bytes: 0, total: 0, reason: 0})),
  cancel: jest.fn(async () => true),
  isMetered: jest.fn(async () => false),
};

// El texto de un .docx o .xlsx adjunto.
NativeModules.LocalMindDocuments = {
  extractText: jest.fn(async () => ({text: '# Informe\n\nVentas de enero: 120.', truncated: false})),
};

// Tamaños de tensores de un .gguf. Por defecto, un modelo sin tablas que se
// lean por filas: la estimación de memoria cuenta el archivo entero.
NativeModules.LocalMindGguf = {
  tensorBytes: jest.fn(async () => ({perLayerEmbd: 0, tokenEmbd: 0, output: 0, experts: 0, expertsPerToken: 0, tensors: 0})),
};

// LiteRT-LM. Por defecto carga en GPU y responde "hola" en dos trozos, que
// llegan como el nativo los manda: eventos y después la promesa. Los tests que
// quieren otra cosa cambian `send` o `load` con mockImplementation.
NativeModules.LocalMindLiteRt = {
  load: jest.fn(async (_path, options) => ({
    backend: options.preferGpu ? 'gpu' : 'cpu',
    maxNumTokens: options.maxNumTokens,
    engineId: 7,
  })),
  reset: jest.fn(async () => {}),
  send: jest.fn(async () => {
    const {DeviceEventEmitter} = require('react-native');
    DeviceEventEmitter.emit('LocalMindLiteRtDelta', {content: 'ho'});
    DeviceEventEmitter.emit('LocalMindLiteRtDelta', {content: 'la'});
    return {
      interrupted: false,
      chunks: 2,
      ttftMs: 120,
      decodeMs: 100,
      decodeTokens: 2,
      decodeTokensPerSecond: 20,
      contextTokens: 42,
    };
  }),
  stop: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

// Almacén de secretos: el Keystore no existe fuera del binario. Este guarda en
// memoria, sin cifrar, y deja simular lo que en el dispositivo pasa solo: una
// entrada que ya no se puede abrir, o un Keystore que falla al escribir.
// Mismo criterio que arriba: se registra el módulo nativo y los tests pasan
// por el envoltorio de verdad.
const mockSecrets = new Map();
const mockUnreadable = new Set();
NativeModules.LocalMindSecretStore = {
  set: jest.fn(async (id, value) => {
    mockSecrets.set(id, value);
    mockUnreadable.delete(id);
  }),
  get: jest.fn(async id => {
    if (mockUnreadable.has(id)) {
      return {state: 'unreadable'};
    }
    return mockSecrets.has(id)
      ? {state: 'ok', value: mockSecrets.get(id)}
      : {state: 'absent'};
  }),
  check: jest.fn(async id => {
    if (mockUnreadable.has(id)) {
      return 'unreadable';
    }
    return mockSecrets.has(id) ? 'ok' : 'absent';
  }),
  remove: jest.fn(async id => {
    mockSecrets.delete(id);
    mockUnreadable.delete(id);
  }),
  /** Solo tests: deja una entrada guardada pero ilegible. */
  __makeUnreadable: id => mockUnreadable.add(id),
  __reset: () => {
    mockSecrets.clear();
    mockUnreadable.clear();
  },
};

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: {
        CacheDir: '/mock/cache',
        DocumentDir: '/mock/documents',
        DownloadDir: '/mock/external/Download',
      },
      exists: jest.fn(async () => false),
      ls: jest.fn(async () => []),
      unlink: jest.fn(async () => {}),
      mkdir: jest.fn(async () => {}),
      cp: jest.fn(async () => {}),
      mv: jest.fn(async () => {}),
      df: jest.fn(async () => ({internal_free: String(64 * 1024 ** 3)})),
      writeFile: jest.fn(async () => {}),
      readFile: jest.fn(async () => {
        throw new Error('no existe');
      }),
      stat: jest.fn(async () => ({size: 0})),
      lstat: jest.fn(async () => []),
    },
  },
}));

// react-native-mmkv importa react-native-nitro-modules de forma estática, y
// nitro lanza al cargarse fuera del binario nativo. El propio paquete publica
// una implementación en memoria para tests; se enchufa aquí para que el árbol
// de imports no llegue nunca a nitro.
jest.mock('react-native-mmkv', () => {
  const {
    createMockMMKV,
  } = require('react-native-mmkv/lib/createMMKV/createMockMMKV');
  // Colgado de globalThis para que sobreviva a jest.resetModules() y los
  // tests puedan simular un reinicio de la app sin perder lo persistido.
  const g = globalThis;
  if (g.__mmkvInstances == null) {
    g.__mmkvInstances = new Map();
  }
  const instances = g.__mmkvInstances;
  return {
    __esModule: true,
    createMMKV: (config = {id: 'mmkv.default'}) => {
      // Misma instancia por id, como en producción: dos llamadas con el mismo
      // id deben ver los mismos datos.
      if (!instances.has(config.id)) {
        instances.set(config.id, createMockMMKV(config));
      }
      return instances.get(config.id);
    },
    existsMMKV: (id) => instances.has(id),
    deleteMMKV: (id) => {
      instances.delete(id);
    },
  };
});
