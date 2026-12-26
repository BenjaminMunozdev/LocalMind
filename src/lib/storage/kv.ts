/**
 * storage/kv
 *
 * El almacén MMKV y sus claves: el único punto que abre el archivo. Lo de
 * cada área (chats, modelos, ajustes, proveedores) vive en su módulo y pasa
 * por `ready()` de schema.ts, que además lo migra.
 *
 * Aquí no se guarda ningún secreto. MMKV escribe en claro: las claves de API
 * van cifradas al almacén nativo (lib/secrets), y aquí solo queda si un
 * proveedor lleva clave o no.
 */

import {createMMKV} from 'react-native-mmkv';

/* ─── Esquema ─── */

export const SCHEMA_VERSION = 7;

export const KEYS = {
  schemaVersion: 'schemaVersion',
  /** Modelo activo, local o remoto, como un solo JSON. */
  modelActive: 'model.active',
  /** Proveedores remotos configurados, sin claves. */
  providers: 'remote.providers',
  /** Modelos remotos marcados como favoritos. */
  favorites: 'remote.favorites',
  /** Modelos remotos de respaldo, en el orden en que se prueban. */
  fallbacks: 'remote.fallbacks',
  /** Prefijo; la clave completa lleva el id del proveedor. */
  catalog: 'remote.catalog.',
  chatIndex: 'chat.index',
  chatCurrent: 'chat.current',
  /** Prefijo; la clave completa lleva el id de la conversación. */
  chatSession: 'chat.session.',
  settingsTemperature: 'settings.temperature',
  settingsContextTokens: 'settings.contextTokens',
  settingsSystemPrompt: 'settings.systemPrompt',
  settingsEnableThinking: 'settings.enableThinking',
  settingsKeepAlive: 'settings.keepAlive',
  /** Tema elegido en Ajustes; sin valor, el café. */
  settingsTheme: 'settings.theme',
  /** Idioma elegido en Ajustes; sin valor, el del teléfono. */
  settingsLanguage: 'settings.language',
  /** Decoración y fondo de la conversación, como un solo JSON. */
  settingsAppearance: 'settings.appearance',
  /** Carga local que empezó y no terminó: ver `beginModelLoad`. */
  modelLoading: 'model.loading',
  /** Rutas de .litertlm cuya GPU falló en este equipo: van directo a CPU. */
  litertGpuFailed: 'litert.gpuFailed',
  modelMmproj: 'models.mmproj',
  /** Descargas de Hugging Face en curso, como un JSON. */
  modelDownloads: 'models.downloads',
  /** CPU o GPU elegido por el usuario para cada .litertlm, por ruta. */
  litertBackendChoice: 'litert.backendChoice',
  /** API de búsqueda con clave elegida en ajustes; sin valor, búsqueda sin clave. */
  searchApi: 'search.api',
  /** Memoria del usuario: los datos y sus interruptores, como un solo JSON. */
  memory: 'memory',
  /** Lo compartido desde otra app abre una conversación nueva. */
  shareNewChat: 'settings.shareNewChat',
  /** El usuario permitió mandar documentos a proveedores remotos. */
  docsRemote: 'settings.docsRemote',
} as const;

/** Claves del esquema 5, que la migración a 6 lleva a `model.active`. */
export const LEGACY_MODEL_KEYS = {
  path: 'model.path',
  name: 'model.name',
  sizeBytes: 'model.sizeBytes',
} as const;


/* ─── Instancia ─── */

export type Store = ReturnType<typeof createMMKV>;

let store: Store | null | undefined;

/** Devuelve el almacén, o null si no se pudo abrir. Nunca lanza. */
export function getStore(): Store | null {
  if (store !== undefined) {
    return store;
  }
  try {
    store = createMMKV({id: 'localmind'});
  } catch {
    // Sin almacén la app funciona igual, solo que sin persistencia.
    store = null;
  }
  return store;
}
