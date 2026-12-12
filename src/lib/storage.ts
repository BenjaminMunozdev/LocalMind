/**
 * storage
 *
 * Persistencia local sobre MMKV. Un único punto de lectura y escritura para
 * el modelo seleccionado, el estado del chat y los proveedores remotos.
 *
 * Reglas:
 * - Nada de aquí lanza nunca. Si el almacén no abre, si falta el esquema o si
 *   el JSON no valida, se devuelve el estado por defecto y se arranca limpio.
 * - El system prompt no se persiste dentro del chat: se reinyecta al arrancar
 *   desde los ajustes, y estos caen en la constante del hook si no hay nada
 *   guardado. Así cambiar el prompt no obliga a migrar conversaciones.
 * - `blocks` (transcript de UI) y `messages` (contexto del LLM) viven en una
 *   sola clave y se escriben juntos, para que no puedan desincronizarse.
 * - Cada conversación es una clave suya (`chat.session.<id>`) y un índice
 *   aparte guarda solo metadatos, para que arrancar la app lea una
 *   conversación y no el historial entero.
 * - Aquí no se guarda ningún secreto. MMKV escribe en claro: las claves de API
 *   van cifradas al almacén nativo (lib/secrets), y aquí solo queda si un
 *   proveedor lleva clave o no.
 */

import {createMMKV} from 'react-native-mmkv';
import type {ChatMessage} from './chat/types';
import type {GenerationStats} from '../hooks/useLlamaModel';

/* ─── Esquema ─── */

export const SCHEMA_VERSION = 6;

const KEYS = {
  schemaVersion: 'schemaVersion',
  /** Modelo activo, local o remoto, como un solo JSON. */
  modelActive: 'model.active',
  /** Proveedores remotos configurados, sin claves. */
  providers: 'remote.providers',
  /** Modelos remotos marcados como favoritos. */
  favorites: 'remote.favorites',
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
  /** Carga local que empezó y no terminó: ver `beginModelLoad`. */
  modelLoading: 'model.loading',
  /** Rutas de .litertlm cuya GPU falló en este equipo: van directo a CPU. */
  litertGpuFailed: 'litert.gpuFailed',
  modelMmproj: 'models.mmproj',
  /** CPU o GPU elegido por el usuario para cada .litertlm, por ruta. */
  litertBackendChoice: 'litert.backendChoice',
  /** API de búsqueda con clave elegida en ajustes; sin valor, búsqueda sin clave. */
  searchApi: 'search.api',
} as const;

/** Claves del esquema 5, que la migración a 6 lleva a `model.active`. */
const LEGACY_MODEL_KEYS = {
  path: 'model.path',
  name: 'model.name',
  sizeBytes: 'model.sizeBytes',
} as const;

/**
 * Tope híbrido por conversación: se descartan los bloques más antiguos hasta
 * cumplir ambos.
 */
export const MAX_BLOCKS = 200;
export const MAX_STATE_BYTES = 256 * 1024;

/**
 * Topes del historial completo. MMKV mapea el archivo entero en memoria, así
 * que el presupuesto global manda: en la práctica muerde antes que el número
 * de conversaciones. Al descartar se lleva la cuenta para poder decirlo en la
 * pantalla en vez de perderlas en silencio.
 */
export const MAX_SESSIONS = 20;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
/** Corte del título derivado del primer turno del usuario. */
export const MAX_TITLE_CHARS = 60;

/* ─── Tipos persistidos ─── */

export interface StoredBlock {
  id: string;
  kind: 'user' | 'text' | 'system' | 'reasoning';
  text: string;
  /** Imágenes que el usuario adjuntó a su mensaje (rutas de archivo). */
  images?: string[];
  level?: 'info' | 'error' | 'success';
  /**
   * El turno quedó a medias: el sistema mató el proceso mientras el modelo
   * escribía. Se conserva lo que llegó a generarse y se marca, porque no es
   * una respuesta cerrada y no vuelve al contexto del modelo.
   */
  partial?: boolean;
  /**
   * Lectura y escritura del turno que produjo esta respuesta. Cada una
   * guarda las suyas: la conversación queda con su historial de velocidades.
   * Las guardadas antes de esto no las tienen.
   */
  stats?: GenerationStats;
  /**
   * Resultados de búsqueda que el modelo tuvo delante para esta respuesta:
   * sirven para comprobar de dónde sacó los datos.
   */
  sources?: {title: string; url: string}[];
}

/**
 * El contexto del LLM tal como se guarda: el mismo contrato que usan los
 * motores, herramientas incluidas, para que el modo agéntico no obligue a
 * migrar el historial.
 */
export type StoredMessage = ChatMessage;

export interface ChatState {
  blocks: StoredBlock[];
  messages: StoredMessage[];
}

/**
 * Proveedor de un modelo remoto, tal como se llamaba al hablar con él. Se
 * copia el nombre a propósito: si luego se renombra o se borra, el historial
 * sigue diciendo la verdad sobre adónde fue la conversación.
 */
export interface ProviderTag {
  id: string;
  name: string;
}

/**
 * Con qué motor y en qué acelerador corrió un modelo local. Se guarda con la
 * conversación: el mismo modelo en otro motor o en CPU no responde igual.
 */
export interface EngineTag {
  runtime: 'llama' | 'litert';
  backend: 'gpu' | 'cpu';
}

/** Lo que el índice sabe de una conversación sin abrirla. */
export interface SessionMeta {
  id: string;
  /** Derivado del primer turno del usuario; nunca lo escribe el usuario. */
  title: string;
  updatedAt: number;
  blocks: number;
  bytes: number;
  /**
   * Modelo con el que se habló por última vez, si se sabe: el nombre del
   * .gguf o el id del modelo remoto.
   */
  model: string | null;
  /** Presente solo si ese modelo era remoto. */
  provider?: ProviderTag;
  /** Presente solo si ese modelo era local. */
  engine?: EngineTag;
  /**
   * Algún turno de esta conversación salió del dispositivo. No vuelve a
   * false: basta un turno remoto para que el historial entero se haya enviado.
   */
  leftDevice?: boolean;
}

/** Cómo se describe el modelo de una conversación al guardarla. */
export interface SessionOrigin {
  provider?: ProviderTag | null;
  engine?: EngineTag | null;
  leftDevice?: boolean;
}

export interface ChatIndex {
  /** Más reciente primero. */
  sessions: SessionMeta[];
  /** Conversaciones descartadas por tope desde que se instaló la app. */
  dropped: number;
  droppedAt: number | null;
}

export interface ModelRef {
  path: string;
  name: string;
  sizeBytes: number;
}

/** El modelo que responde: un .gguf en disco o uno servido por un proveedor. */
export type ActiveModel =
  | ({kind: 'local'} & ModelRef)
  | {kind: 'remote'; providerId: string; model: string};

/**
 * Un proveedor compatible con OpenAI. La clave no está aquí: `hasKey` dice
 * si la lleva, y el valor vive cifrado en el almacén nativo. Guardarlo
 * permite distinguir un proveedor que no pide clave de uno que la perdió al
 * pasar a otro dispositivo.
 */
export interface StoredProvider {
  id: string;
  name: string;
  /** Normalizada: https, sin barra final. */
  baseUrl: string;
  hasKey: boolean;
  createdAt: number;
}

export interface FavoriteModel {
  providerId: string;
  modelId: string;
}

/** Lo que se guarda de cada modelo de `/models`: lo justo para el selector. */
export interface CatalogModel {
  id: string;
  name?: string;
  contextLength?: number;
}

export interface CatalogCache {
  fetchedAt: number;
  models: CatalogModel[];
}

export interface Settings {
  /** 0.0–2.0 en pasos de 0.1. */
  temperature: number;
  /** null = automático: lo decide el hook según la RAM del dispositivo. */
  contextTokens: number | null;
  systemPrompt: string;
  /**
   * Razonamiento del modelo. Requiere jinja: es la plantilla del propio .gguf
   * la que lo abre o lo cierra. Con false el modelo que igualmente razone se
   * sigue detectando, solo que ya no se le pide que lo haga.
   */
  enableThinking: boolean;
  /**
   * Mantener vivo el proceso en segundo plano con un servicio en primer plano.
   * Con false se hace lo contrario: al salir se detiene la generación y se
   * libera el contexto, y al volver se recarga. Perder el modelo a propósito
   * es mejor que perderlo por sorpresa a media respuesta.
   */
  keepAlive: boolean;
}

/** Pasos del stepper de contexto, como en el artboard. */
export const CONTEXT_STEPS = [2048, 4096, 8192, 16384, 32768] as const;
export const TEMPERATURE_MIN = 0;
export const TEMPERATURE_MAX = 2;
export const TEMPERATURE_STEP = 0.1;
export const MAX_PROMPT_CHARS = 2048;

/* ─── Instancia ─── */

type Store = ReturnType<typeof createMMKV>;

let store: Store | null | undefined;
let schemaChecked = false;

/** Devuelve el almacén, o null si no se pudo abrir. Nunca lanza. */
function getStore(): Store | null {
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

/**
 * Migración.
 *
 * 1 → 2 añadió los ajustes y 2 → 3 el razonamiento: ninguna convierte datos,
 * lo nuevo nace ausente y cada lectura cae en su valor por defecto.
 *
 * 3 → 4 sí convierte: la conversación única de `chat.state` pasa a ser la
 * primera del historial, con su entrada en el índice, sin perder nada.
 *
 * 5 → 6 junta las tres claves del modelo en `model.active`, que ahora puede
 * ser local o remoto. Proveedores, favoritos y catálogo nacen ausentes.
 *
 * El descarte total queda para versiones desconocidas: datos de un esquema
 * que no sabemos leer, o de una versión posterior tras instalar una app más
 * vieja. Ahí arrancar limpio es lo único honesto.
 */
function ensureSchema(s: Store): void {
  if (schemaChecked) {
    return;
  }
  schemaChecked = true;

  const version = s.getNumber(KEYS.schemaVersion);
  if (version === SCHEMA_VERSION) {
    return;
  }
  if (version === 1 || version === 2 || version === 3) {
    adoptLoneChat(s);
    adoptModelRef(s);
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    return;
  }
  if (version === 4 || version === 5) {
    // La 5 solo añadió un ajuste con valor por defecto. La 6 junta el modelo
    // en una clave; el historial se queda tal cual, porque la etiqueta de
    // proveedor es opcional y una conversación sin ella es local.
    adoptModelRef(s);
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    return;
  }
  if (version !== undefined || s.getAllKeys().length > 0) {
    s.clearAll();
  }
  s.set(KEYS.schemaVersion, SCHEMA_VERSION);
}

/** La conversación única de los esquemas 1–3 se convierte en la primera. */
function adoptLoneChat(s: Store): void {
  const raw = s.getString('chat.state');
  const updatedAt = s.getNumber('chat.updatedAt');
  s.remove('chat.state');
  s.remove('chat.updatedAt');
  if (!raw) {
    return;
  }
  const id = newSessionId();
  s.set(KEYS.chatSession + id, raw);
  let blocks: StoredBlock[] = [];
  try {
    const parsed = JSON.parse(raw) as {blocks?: unknown};
    if (Array.isArray(parsed.blocks)) {
      blocks = parsed.blocks.filter(isStoredBlock);
    }
  } catch {
    // Un chat ilegible se queda sin título ni cuenta, pero no se pierde.
  }
  writeIndex(s, {
    sessions: [
      {
        id,
        title: titleOf(blocks),
        updatedAt: updatedAt ?? Date.now(),
        blocks: blocks.length,
        bytes: utf8Length(raw),
        model: s.getString(LEGACY_MODEL_KEYS.name) ?? null,
      },
    ],
    dropped: 0,
    droppedAt: null,
  });
  s.set(KEYS.chatCurrent, id);
}

/**
 * Las tres claves del modelo pasan a una. Sin ruta no hay referencia válida
 * que conservar: el arranque la buscaría en disco y no la encontraría.
 */
function adoptModelRef(s: Store): void {
  const path = s.getString(LEGACY_MODEL_KEYS.path);
  const name = s.getString(LEGACY_MODEL_KEYS.name);
  const sizeBytes = s.getNumber(LEGACY_MODEL_KEYS.sizeBytes);
  s.remove(LEGACY_MODEL_KEYS.path);
  s.remove(LEGACY_MODEL_KEYS.name);
  s.remove(LEGACY_MODEL_KEYS.sizeBytes);
  if (path && name) {
    const active: ActiveModel = {
      kind: 'local',
      path,
      name,
      sizeBytes: sizeBytes ?? 0,
    };
    s.set(KEYS.modelActive, JSON.stringify(active));
  }
}

/** Almacén listo y migrado, o null. Nunca lanza. */
function ready(): Store | null {
  const s = getStore();
  if (!s) {
    return null;
  }
  try {
    ensureSchema(s);
    return s;
  } catch {
    return null;
  }
}

/* ─── Validación ─── */

function isStoredBlock(value: unknown): value is StoredBlock {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const b = value as Record<string, unknown>;
  if (typeof b.id !== 'string' || typeof b.text !== 'string') {
    return false;
  }
  if (
    b.kind !== 'user' &&
    b.kind !== 'text' &&
    b.kind !== 'system' &&
    b.kind !== 'reasoning'
  ) {
    return false;
  }
  if (b.kind === 'system') {
    // El renderizador de bloques de sistema indexa por `level`.
    return b.level === 'info' || b.level === 'error' || b.level === 'success';
  }
  return true;
}

function isToolCall(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const c = value as Record<string, unknown>;
  const fn = c.function as Record<string, unknown> | undefined;
  return (
    typeof c.id === 'string' &&
    c.type === 'function' &&
    typeof fn === 'object' &&
    fn !== null &&
    typeof fn.name === 'string' &&
    typeof fn.arguments === 'string'
  );
}

function isStoredMessage(value: unknown): value is StoredMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  switch (m.role) {
    case 'system':
    case 'user':
      return typeof m.content === 'string';
    case 'assistant':
      // Un turno de solo llamadas a herramientas no tiene texto.
      return (
        (typeof m.content === 'string' || m.content === null) &&
        (m.tool_calls === undefined ||
          (Array.isArray(m.tool_calls) && m.tool_calls.every(isToolCall))) &&
        (m.extra === undefined ||
          (typeof m.extra === 'object' && m.extra !== null))
      );
    case 'tool':
      return typeof m.content === 'string' && typeof m.tool_call_id === 'string';
    default:
      return false;
  }
}

/* ─── Tope ─── */

/** Longitud en bytes UTF-8, sin depender de Buffer/TextEncoder. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4; // par surrogate: se consume también la unidad siguiente
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Recorta por número de bloques y luego por bytes, descartando siempre los
 * más antiguos. El descarte por bytes va en lotes proporcionales al exceso
 * para converger en pocas iteraciones en vez de reserializar 200 veces.
 *
 * Si un único bloque ya supera el tope se guarda igualmente: perder el turno
 * entero sería peor que exceder el presupuesto.
 */
function trimToBudget(state: ChatState): {json: string; blocks: StoredBlock[]} {
  let blocks =
    state.blocks.length > MAX_BLOCKS
      ? state.blocks.slice(-MAX_BLOCKS)
      : state.blocks;

  let json = JSON.stringify({blocks, messages: state.messages});
  let bytes = utf8Length(json);

  while (bytes > MAX_STATE_BYTES && blocks.length > 1) {
    const perBlock = Math.max(1, Math.floor(bytes / blocks.length));
    const drop = Math.max(
      1,
      Math.min(blocks.length - 1, Math.ceil((bytes - MAX_STATE_BYTES) / perBlock)),
    );
    blocks = blocks.slice(drop);
    json = JSON.stringify({blocks, messages: state.messages});
    bytes = utf8Length(json);
  }

  return {json, blocks};
}

/* ─── Chat ─── */

/** Id opaco y ordenable: instante en base 36 más cuatro caracteres al azar. */
export function newSessionId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Título derivado del primer turno del usuario. No lo escribe nadie a mano. */
function titleOf(blocks: StoredBlock[]): string {
  const first = blocks.find(b => b.kind === 'user') ?? blocks[0];
  const flat = (first?.text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) {
    return 'sin título';
  }
  if (flat.length <= MAX_TITLE_CHARS) {
    return flat;
  }
  const cut = flat.slice(0, MAX_TITLE_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${space > MAX_TITLE_CHARS / 2 ? cut.slice(0, space) : cut}…`;
}

function isProviderTag(value: unknown): value is ProviderTag {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const t = value as Record<string, unknown>;
  return typeof t.id === 'string' && typeof t.name === 'string';
}

function isEngineTag(value: unknown): value is EngineTag {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const t = value as Record<string, unknown>;
  return (
    (t.runtime === 'llama' || t.runtime === 'litert') &&
    (t.backend === 'gpu' || t.backend === 'cpu')
  );
}

function isSessionMeta(value: unknown): value is SessionMeta {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    typeof m.title === 'string' &&
    typeof m.updatedAt === 'number' &&
    typeof m.blocks === 'number' &&
    typeof m.bytes === 'number' &&
    (typeof m.model === 'string' || m.model === null)
  );
}

/**
 * Los campos opcionales se validan aparte: uno malformado se descarta sin
 * tirar la conversación entera. `leftDevice` solo cuenta si es true: lo que
 * no se sabe no se puede afirmar.
 */
function cleanMeta(meta: SessionMeta): SessionMeta {
  const {provider, engine, leftDevice, ...rest} = meta;
  return {
    ...rest,
    ...(isProviderTag(provider)
      ? {provider: {id: provider.id, name: provider.name}}
      : {}),
    ...(isEngineTag(engine)
      ? {engine: {runtime: engine.runtime, backend: engine.backend}}
      : {}),
    ...(leftDevice === true ? {leftDevice: true} : {}),
  };
}

const EMPTY_INDEX: ChatIndex = {sessions: [], dropped: 0, droppedAt: null};

function readIndex(s: Store): ChatIndex {
  try {
    const raw = s.getString(KEYS.chatIndex);
    if (!raw) {
      return {...EMPTY_INDEX};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return {...EMPTY_INDEX};
    }
    const {sessions, dropped, droppedAt} = parsed as Record<string, unknown>;
    return {
      sessions: Array.isArray(sessions)
        ? sessions.filter(isSessionMeta).map(cleanMeta)
        : [],
      dropped: typeof dropped === 'number' ? dropped : 0,
      droppedAt: typeof droppedAt === 'number' ? droppedAt : null,
    };
  } catch {
    return {...EMPTY_INDEX};
  }
}

function writeIndex(s: Store, index: ChatIndex): void {
  // Más reciente primero: es el orden en el que se lee la pantalla.
  const sessions = [...index.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  s.set(KEYS.chatIndex, JSON.stringify({...index, sessions}));
}

/**
 * Aplica los topes del historial, descartando siempre la más antigua y nunca
 * la abierta. Devuelve el índice ya recortado, con la cuenta de descartes al
 * día para que la pantalla pueda decirlo.
 */
function enforceBudget(s: Store, index: ChatIndex, keepId: string): ChatIndex {
  const sessions = [...index.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  let dropped = index.dropped;
  let droppedAt = index.droppedAt;
  const total = () => sessions.reduce((sum, m) => sum + m.bytes, 0);

  while (sessions.length > MAX_SESSIONS || total() > MAX_TOTAL_BYTES) {
    let victim = -1;
    for (let i = sessions.length - 1; i >= 0; i--) {
      if (sessions[i].id !== keepId) {
        victim = i;
        break;
      }
    }
    if (victim === -1) {
      // Solo queda la abierta: su propio tope por conversación ya la acota.
      break;
    }
    const [gone] = sessions.splice(victim, 1);
    s.remove(KEYS.chatSession + gone.id);
    dropped += 1;
    droppedAt = Date.now();
  }

  return {sessions, dropped, droppedAt};
}

/** El historial completo, solo metadatos. Nunca lanza. */
export function loadIndex(): ChatIndex {
  const s = ready();
  if (!s) {
    return {...EMPTY_INDEX};
  }
  try {
    return readIndex(s);
  } catch {
    return {...EMPTY_INDEX};
  }
}

/** Id de la conversación abierta. Si no hay ninguna, abre una. */
export function currentSessionId(): string {
  const s = ready();
  if (!s) {
    return newSessionId();
  }
  try {
    const id = s.getString(KEYS.chatCurrent);
    if (id) {
      return id;
    }
    const fresh = newSessionId();
    s.set(KEYS.chatCurrent, fresh);
    return fresh;
  } catch {
    return newSessionId();
  }
}

/** Contenido de una conversación cualquiera, o null. Nunca lanza. */
export function loadSession(id: string): ChatState | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.chatSession + id);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const {blocks, messages} = parsed as Record<string, unknown>;
    if (!Array.isArray(blocks) || !Array.isArray(messages)) {
      return null;
    }
    return {
      blocks: blocks.filter(isStoredBlock),
      messages: messages.filter(isStoredMessage),
    };
  } catch {
    // JSON corrupto: se descarta esa conversación, no la instalación entera.
    deleteSession(id);
    return null;
  }
}

/** Contenido de la conversación abierta, o null. Nunca lanza. */
export function loadChatState(): ChatState | null {
  return loadSession(currentSessionId());
}

/**
 * Escribe blocks y messages de la conversación abierta en una sola clave,
 * aplica el tope por conversación y actualiza el índice.
 *
 * Una conversación vacía no se indexa: «nueva» abre uno de estos huecos y
 * hasta el primer turno no hay nada que guardar.
 */
export function saveChatState(
  blocks: StoredBlock[],
  messages: StoredMessage[],
  model: string | null = null,
  origin: SessionOrigin = {},
): StoredBlock[] {
  const s = ready();
  if (!s) {
    return blocks;
  }
  try {
    const id = currentSessionId();
    const index = readIndex(s);
    // El system prompt se reinyecta al cargar, no se guarda: una conversación
    // recién abierta trae ese único mensaje y sigue estando vacía.
    const persistable = messages.filter(m => m.role !== 'system');

    if (blocks.length === 0 && persistable.length === 0) {
      s.remove(KEYS.chatSession + id);
      writeIndex(s, {
        ...index,
        sessions: index.sessions.filter(m => m.id !== id),
      });
      return blocks;
    }

    const {json, blocks: kept} = trimToBudget({blocks, messages: persistable});
    s.set(KEYS.chatSession + id, json);

    // Estrictamente creciente: dos guardados en el mismo milisegundo dejarían
    // el orden del historial —y con él, cuál se descarta— al azar.
    const newest = index.sessions.reduce((max, m) => Math.max(max, m.updatedAt), 0);
    const previous = index.sessions.find(m => m.id === id);
    const meta: SessionMeta = {
      id,
      title: titleOf(kept),
      updatedAt: Math.max(Date.now(), newest + 1),
      blocks: kept.length,
      bytes: utf8Length(json),
      model,
      // El proveedor describe al modelo de ahora: va y viene con él.
      ...(origin.provider ? {provider: {...origin.provider}} : {}),
      ...(origin.engine ? {engine: {...origin.engine}} : {}),
      // Salir del dispositivo no se deshace.
      ...(previous?.leftDevice || origin.leftDevice ? {leftDevice: true} : {}),
    };
    const merged = [...index.sessions.filter(m => m.id !== id), meta];
    writeIndex(s, enforceBudget(s, {...index, sessions: merged}, id));
    return kept;
  } catch {
    return blocks;
  }
}

/**
 * Cierra la conversación abierta y abre otra en blanco.
 *
 * No borra nada: la anterior ya está escrita bajo su propio id y sigue en el
 * índice, así que «nueva» dejó de ser destructiva.
 */
export function startNewSession(): string {
  const s = ready();
  const id = newSessionId();
  if (!s) {
    return id;
  }
  try {
    s.set(KEYS.chatCurrent, id);
  } catch {
    // Sin almacén, la conversación nueva vive solo en memoria.
  }
  return id;
}

/** Abre una conversación del historial y devuelve su contenido. */
export function openSession(id: string): ChatState | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    s.set(KEYS.chatCurrent, id);
  } catch {
    return null;
  }
  return loadSession(id);
}

/** Borra una conversación del historial. Devuelve el índice resultante. */
export function deleteSession(id: string): ChatIndex {
  const s = ready();
  if (!s) {
    return {...EMPTY_INDEX};
  }
  try {
    s.remove(KEYS.chatSession + id);
    const index = readIndex(s);
    const next = {
      ...index,
      sessions: index.sessions.filter(m => m.id !== id),
    };
    writeIndex(s, next);
    if (s.getString(KEYS.chatCurrent) === id) {
      s.set(KEYS.chatCurrent, newSessionId());
    }
    return next;
  } catch {
    return {...EMPTY_INDEX};
  }
}

/** Borra la conversación abierta, contenido e índice. */
export function clearChatState(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    deleteSession(s.getString(KEYS.chatCurrent) ?? currentSessionId());
  } catch {
    // Nada que hacer.
  }
}

/* ─── Modelo ─── */

function isActiveModel(value: unknown): value is ActiveModel {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  if (m.kind === 'local') {
    return (
      typeof m.path === 'string' &&
      m.path.length > 0 &&
      typeof m.name === 'string' &&
      typeof m.sizeBytes === 'number'
    );
  }
  if (m.kind === 'remote') {
    return (
      typeof m.providerId === 'string' &&
      typeof m.model === 'string' &&
      m.model.length > 0
    );
  }
  return false;
}

/** El modelo activo, local o remoto, o null. Nunca lanza. */
export function loadActiveModel(): ActiveModel | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.modelActive);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isActiveModel(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveActiveModel(active: ActiveModel): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.modelActive, JSON.stringify(active));
  } catch {
    // Nada que hacer.
  }
}

export function clearActiveModel(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.modelActive);
  } catch {
    // Nada que hacer.
  }
}

/** Referencia al último .gguf cargado, o null si no hay o el activo es remoto. */
export function loadModelRef(): ModelRef | null {
  const active = loadActiveModel();
  if (active?.kind !== 'local') {
    return null;
  }
  const {path, name, sizeBytes} = active;
  return {path, name, sizeBytes};
}

export function saveModelRef(ref: ModelRef): void {
  saveActiveModel({kind: 'local', ...ref});
}

/**
 * Suelta la referencia al .gguf. Si el activo es remoto no hay nada local que
 * soltar, y borrarlo dejaría al usuario sin el modelo que eligió.
 */
export function clearModelRef(): void {
  if (loadActiveModel()?.kind === 'local') {
    clearActiveModel();
  }
}

/* ─── Carga en curso ─── */

/**
 * Un .gguf que no cabe no siempre lanza: si el sistema mata el proceso por
 * memoria, o el backend nativo aborta, la app se cierra sin que llegue ningún
 * error a JS y el intento de reserva nunca corre. Por eso la carga se apunta
 * antes de empezar (MMKV escribe en el acto) y se borra al terminar. Si al
 * volver a abrir la marca sigue ahí, esa carga cerró la app.
 */
export interface PendingLoad {
  path: string;
  /** Cargas de este archivo que empezaron y cerraron la app. */
  crashes: number;
}

export function loadPendingLoad(): PendingLoad | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.modelLoading);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.path === 'string' &&
      typeof parsed?.crashes === 'number'
    ) {
      return {path: parsed.path, crashes: parsed.crashes};
    }
  } catch {
    // Marca ilegible: como si no hubiera.
  }
  return null;
}

/**
 * Apunta que empieza la carga de `path` y devuelve cuántas veces esa misma
 * carga cerró antes la app. Una marca de otro archivo ya no sirve y se pisa.
 */
export function beginModelLoad(path: string): number {
  const previous = loadPendingLoad();
  const crashes = previous?.path === path ? previous.crashes + 1 : 0;
  const s = ready();
  if (s) {
    try {
      s.set(KEYS.modelLoading, JSON.stringify({path, crashes}));
    } catch {
      // Sin marca solo se pierde la protección, no la carga.
    }
  }
  return crashes;
}

/** La carga terminó, bien o con un error que sí llegó a JS. */
export function endModelLoad(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.modelLoading);
  } catch {
    // Nada que hacer.
  }
}

/* ─── GPU de LiteRT-LM ─── */

/**
 * Archivos .litertlm cuya última carga en GPU falló. Probar la GPU cuesta
 * una carga entera antes de caer a CPU: la siguiente va directo a CPU. Pero
 * la marca no es para siempre: el fallo suele ser de memoria (Gemma E4B
 * falló con otras apps abiertas y cargó en GPU con ellas cerradas), así que
 * tras esa carga en CPU se borra y la siguiente vuelve a probar la GPU.
 */
function readGpuFailed(): string[] {
  const s = ready();
  if (!s) {
    return [];
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.litertGpuFailed) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(p => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

export function hasGpuFailed(path: string): boolean {
  return readGpuFailed().includes(path);
}

export function clearGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || !current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify(current.filter(p => p !== path)));
  } catch {
    // Con la marca, la próxima carga va en CPU una vez más, nada más.
  }
}

export function markGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify([...current, path]));
  } catch {
    // Sin la marca se vuelve a probar la GPU, nada más.
  }
}

export function forgetGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || !current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify(current.filter(p => p !== path)));
  } catch {
    // Queda apuntado; solo cuesta cargar en CPU.
  }
}

/**
 * CPU o GPU, elegido por el usuario para cada .litertlm (el aviso de GPU de
 * confirmLoad). Las cargas que no pasan por el aviso, como la del arranque,
 * respetan la elección; sin elección, el arranque pregunta antes de cargar
 * en GPU un modelo grande.
 */
export type BackendChoice = 'cpu' | 'gpu';

function readBackendChoices(): Record<string, BackendChoice> {
  const s = ready();
  if (!s) {
    return {};
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.litertBackendChoice) ?? '{}');
    const out: Record<string, BackendChoice> = {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [path, choice] of Object.entries(parsed)) {
        if (choice === 'cpu' || choice === 'gpu') {
          out[path] = choice;
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadBackendChoice(path: string): BackendChoice | null {
  return readBackendChoices()[path] ?? null;
}

export function saveBackendChoice(path: string, choice: BackendChoice): void {
  const s = ready();
  const current = readBackendChoices();
  if (!s || current[path] === choice) {
    return;
  }
  try {
    s.set(KEYS.litertBackendChoice, JSON.stringify({...current, [path]: choice}));
  } catch {
    // Sin la elección guardada, el arranque vuelve a preguntar, nada más.
  }
}

/* ─── Búsqueda web ─── */

/** APIs de búsqueda con clave. La clave va en el almacén cifrado, no aquí. */
export type SearchApi = 'you' | 'brave' | 'tavily';

export function loadSearchApi(): SearchApi | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const v = s.getString(KEYS.searchApi);
    return v === 'you' || v === 'brave' || v === 'tavily' ? v : null;
  } catch {
    return null;
  }
}

/** null vuelve a la búsqueda sin clave. Nunca lanza. */
export function saveSearchApi(api: SearchApi | null): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    if (api === null) {
      s.remove(KEYS.searchApi);
    } else {
      s.set(KEYS.searchApi, api);
    }
  } catch {
    // Sin guardar, la búsqueda sigue sin clave.
  }
}

/* ─── Proveedores remotos ─── */

/** Topes de lo que se guarda. MMKV mapea el archivo entero en memoria. */
export const MAX_PROVIDERS = 16;
export const MAX_PROVIDER_NAME = 32;
export const MAX_CATALOG_MODELS = 2000;

function isStoredProvider(value: unknown): value is StoredProvider {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const p = value as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.baseUrl === 'string' &&
    typeof p.hasKey === 'boolean' &&
    typeof p.createdAt === 'number'
  );
}

function readJsonArray<T>(
  s: Store,
  key: string,
  guard: (value: unknown) => value is T,
): T[] {
  try {
    const raw = s.getString(key);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(guard) : [];
  } catch {
    return [];
  }
}

/** Id opaco para un proveedor nuevo. Es también el id de su secreto. */
export function newProviderId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Proveedores en el orden en que se crearon. Nunca lanza. */
export function loadProviders(): StoredProvider[] {
  const s = ready();
  if (!s) {
    return [];
  }
  return readJsonArray(s, KEYS.providers, isStoredProvider).sort(
    (a, b) => a.createdAt - b.createdAt,
  );
}

export function loadProvider(id: string): StoredProvider | null {
  return loadProviders().find(p => p.id === id) ?? null;
}

/** Crea o sustituye por id. Devuelve false si no se pudo escribir. */
export function upsertProvider(provider: StoredProvider): boolean {
  const s = ready();
  if (!s) {
    return false;
  }
  try {
    const rest = loadProviders().filter(p => p.id !== provider.id);
    s.set(KEYS.providers, JSON.stringify([...rest, provider]));
    return true;
  } catch {
    return false;
  }
}

/**
 * Borra un proveedor y lo que cuelga de él: favoritos, catálogo y, si era el
 * modelo activo, la referencia. La clave cifrada la borra quien llama, porque
 * vive en otro almacén. Las conversaciones conservan su etiqueta.
 */
export function removeProvider(id: string): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    const providers = loadProviders().filter(p => p.id !== id);
    const favorites = loadFavorites().filter(f => f.providerId !== id);
    const active = loadActiveModel();
    s.set(KEYS.providers, JSON.stringify(providers));
    s.set(KEYS.favorites, JSON.stringify(favorites));
    s.remove(KEYS.catalog + id);
    if (active?.kind === 'remote' && active.providerId === id) {
      s.remove(KEYS.modelActive);
    }
  } catch {
    // Nada que hacer.
  }
}

/* ─── Favoritos ─── */

function isFavorite(value: unknown): value is FavoriteModel {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const f = value as Record<string, unknown>;
  return typeof f.providerId === 'string' && typeof f.modelId === 'string';
}

/** En el orden en que se marcaron. Nunca lanza. */
export function loadFavorites(): FavoriteModel[] {
  const s = ready();
  if (!s) {
    return [];
  }
  return readJsonArray(s, KEYS.favorites, isFavorite);
}

export function setFavorite(
  providerId: string,
  modelId: string,
  favorite: boolean,
): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    const rest = loadFavorites().filter(
      f => !(f.providerId === providerId && f.modelId === modelId),
    );
    s.set(
      KEYS.favorites,
      JSON.stringify(favorite ? [...rest, {providerId, modelId}] : rest),
    );
  } catch {
    // Nada que hacer.
  }
}

/* ─── Catálogo ─── */

function isCatalogModel(value: unknown): value is CatalogModel {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    (m.name === undefined || typeof m.name === 'string') &&
    (m.contextLength === undefined || typeof m.contextLength === 'number')
  );
}

/** Última lista de `/models` de un proveedor, o null. Nunca lanza. */
export function loadCatalog(providerId: string): CatalogCache | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.catalog + providerId);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.models)) {
      return null;
    }
    return {
      fetchedAt: parsed.fetchedAt,
      models: parsed.models.filter(isCatalogModel),
    };
  } catch {
    return null;
  }
}

/** Olvida la lista de un proveedor: la de otra URL no le sirve. */
export function clearCatalog(providerId: string): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.catalog + providerId);
  } catch {
    // Nada que hacer.
  }
}

/**
 * Guarda la lista recortada a lo que usa el selector. OpenRouter devuelve
 * cientos de modelos con descripción y precios: aquí solo entran id, nombre
 * y ventana.
 */
export function saveCatalog(providerId: string, models: CatalogModel[]): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    const trimmed = models.slice(0, MAX_CATALOG_MODELS).map(m => ({
      id: m.id,
      ...(m.name ? {name: m.name} : {}),
      ...(m.contextLength ? {contextLength: m.contextLength} : {}),
    }));
    s.set(
      KEYS.catalog + providerId,
      JSON.stringify({fetchedAt: Date.now(), models: trimmed}),
    );
  } catch {
    // Nada que hacer.
  }
}

/* ─── Ajustes ─── */

/** Redondea al paso de 0.1 y recorta al rango. Un valor basura cae al defecto. */
export function clampTemperature(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const stepped = Math.round(value / TEMPERATURE_STEP) * TEMPERATURE_STEP;
  const bounded = Math.min(TEMPERATURE_MAX, Math.max(TEMPERATURE_MIN, stepped));
  // El paso de 0.1 en coma flotante deja cola; se corta a un decimal.
  return Math.round(bounded * 10) / 10;
}

/** Solo se acepta un valor de la escalera; cualquier otro se ignora. */
function readContextTokens(value: number | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  return (CONTEXT_STEPS as readonly number[]).includes(value) ? value : null;
}

/**
 * System prompts de fábrica anteriores. Guardar cualquier ajuste guardaba
 * también el prompt, así que quien tocó la temperatura se quedó con el de
 * fábrica de ese momento aunque nunca lo editara. Uno de estos, tal cual, se
 * lee como "el de fábrica" y recibe el actual. Uno editado no se toca.
 */
const LEGACY_DEFAULT_PROMPTS: readonly string[] = [
  // Hasta diciembre de 2026: no decía que el modelo podía buscar, y con él
  // Gemma 4 E2B contestaba "no tengo acceso a internet".
  'Eres un asistente de IA. Si el usuario pregunta por eventos recientes, ' +
  'noticias, o información que desconoces, DEBES buscar en internet usando ' +
  'exactamente este formato: [BUSCAR:tu consulta]. El sistema pausará tu ' +
  'respuesta, realizará la búsqueda y te devolverá los resultados con el ' +
  'prefijo [RESULTADO WEB]. Usa esos resultados para continuar tu respuesta ' +
  'de forma natural.',
  // 8 de diciembre de 2026: lo mismo en 301 tokens, que con los .gguf en
  // CPU sumaba unos 13 s a cada primera respuesta. Copiado tal cual,
  // también su \t sin escapar (salía como tabulador).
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
];

/**
 * Ajustes guardados, con los defaults del llamante donde no haya nada.
 * Los defaults viven en el hook: la temperatura y el system prompt son suyos,
 * no del almacén.
 */
export function loadSettings(defaults: Settings): Settings {
  const s = ready();
  if (!s) {
    return defaults;
  }
  try {
    const prompt = s.getString(KEYS.settingsSystemPrompt);
    return {
      temperature: s.contains(KEYS.settingsTemperature)
        ? clampTemperature(
            s.getNumber(KEYS.settingsTemperature),
            defaults.temperature,
          )
        : defaults.temperature,
      contextTokens: readContextTokens(s.getNumber(KEYS.settingsContextTokens)),
      systemPrompt:
        typeof prompt === 'string' &&
        prompt.length > 0 &&
        !LEGACY_DEFAULT_PROMPTS.includes(prompt)
          ? prompt.slice(0, MAX_PROMPT_CHARS)
          : defaults.systemPrompt,
      enableThinking: s.contains(KEYS.settingsEnableThinking)
        ? s.getBoolean(KEYS.settingsEnableThinking) === true
        : defaults.enableThinking,
      keepAlive: s.contains(KEYS.settingsKeepAlive)
        ? s.getBoolean(KEYS.settingsKeepAlive) === true
        : defaults.keepAlive,
    };
  } catch {
    return defaults;
  }
}

/**
 * Escribe los ajustes juntos. Nunca lanza.
 *
 * Con `defaultPrompt`, un prompt igual al de fábrica no se guarda: así, si el
 * de fábrica cambia en otra versión, le llega también a quien nunca lo editó.
 */
export function saveSettings(settings: Settings, defaultPrompt?: string): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.settingsTemperature, settings.temperature);
    if (settings.systemPrompt === defaultPrompt) {
      s.remove(KEYS.settingsSystemPrompt);
    } else {
      s.set(
        KEYS.settingsSystemPrompt,
        settings.systemPrompt.slice(0, MAX_PROMPT_CHARS),
      );
    }
    s.set(KEYS.settingsEnableThinking, settings.enableThinking);
    s.set(KEYS.settingsKeepAlive, settings.keepAlive);
    if (settings.contextTokens === null) {
      s.remove(KEYS.settingsContextTokens);
    } else {
      s.set(KEYS.settingsContextTokens, settings.contextTokens);
    }
  } catch {
    // Nada que hacer.
  }
}

/** Borra todo y reinstala el esquema. Para pruebas y para "empezar de cero". */
export function resetAll(): void {
  const s = getStore();
  if (!s) {
    return;
  }
  try {
    s.clearAll();
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    schemaChecked = true;
  } catch {
    // Nada que hacer.
  }
}

/**
 * Lector de imágenes (mmproj) de cada .gguf, por nombre de archivo de los
 * dos. Depende del modelo y no de la cuantización: varias versiones del mismo
 * modelo pueden apuntar al mismo mmproj.
 */
export function loadMmprojMap(): Record<string, string> {
  const s = ready();
  if (!s) {
    return {};
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.modelMmproj) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

/** Asocia (o con null, suelta) el mmproj de un modelo. */
export function saveMmproj(modelFile: string, mmprojFile: string | null): void {
  const s = ready();
  if (!s) {
    return;
  }
  const map = loadMmprojMap();
  if (mmprojFile) {
    map[modelFile] = mmprojFile;
  } else {
    delete map[modelFile];
  }
  try {
    s.set(KEYS.modelMmproj, JSON.stringify(map));
  } catch {
    // Sin guardar: el modelo carga sin lector, que es lo de antes.
  }
}
