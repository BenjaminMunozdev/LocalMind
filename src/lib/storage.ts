/**
 * storage
 *
 * Persistencia local sobre MMKV. Un único punto de lectura y escritura para
 * el modelo seleccionado y el estado del chat.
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
 */

import {createMMKV} from 'react-native-mmkv';

/* ─── Esquema ─── */

export const SCHEMA_VERSION = 5;

const KEYS = {
  schemaVersion: 'schemaVersion',
  modelPath: 'model.path',
  modelName: 'model.name',
  modelSizeBytes: 'model.sizeBytes',
  chatIndex: 'chat.index',
  chatCurrent: 'chat.current',
  /** Prefijo; la clave completa lleva el id de la conversación. */
  chatSession: 'chat.session.',
  settingsTemperature: 'settings.temperature',
  settingsContextTokens: 'settings.contextTokens',
  settingsSystemPrompt: 'settings.systemPrompt',
  settingsEnableThinking: 'settings.enableThinking',
  settingsKeepAlive: 'settings.keepAlive',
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
  level?: 'info' | 'error' | 'success';
  /**
   * El turno quedó a medias: el sistema mató el proceso mientras el modelo
   * escribía. Se conserva lo que llegó a generarse y se marca, porque no es
   * una respuesta cerrada y no vuelve al contexto del modelo.
   */
  partial?: boolean;
}

export interface StoredMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatState {
  blocks: StoredBlock[];
  messages: StoredMessage[];
}

/** Lo que el índice sabe de una conversación sin abrirla. */
export interface SessionMeta {
  id: string;
  /** Derivado del primer turno del usuario; nunca lo escribe el usuario. */
  title: string;
  updatedAt: number;
  blocks: number;
  bytes: number;
  /** Modelo con el que se habló, si se sabe. */
  model: string | null;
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
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    return;
  }
  if (version === 4) {
    // La 5 solo añade un ajuste con valor por defecto: nada que convertir y
    // nada que tirar. El historial de la 4 se queda tal cual.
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
        model: s.getString(KEYS.modelName) ?? null,
      },
    ],
    dropped: 0,
    droppedAt: null,
  });
  s.set(KEYS.chatCurrent, id);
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

function isStoredMessage(value: unknown): value is StoredMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  if (typeof m.content !== 'string') {
    return false;
  }
  return m.role === 'system' || m.role === 'user' || m.role === 'assistant';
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
      sessions: Array.isArray(sessions) ? sessions.filter(isSessionMeta) : [],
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
    const meta: SessionMeta = {
      id,
      title: titleOf(kept),
      updatedAt: Math.max(Date.now(), newest + 1),
      blocks: kept.length,
      bytes: utf8Length(json),
      model,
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

/** Referencia al último modelo cargado, o null. Nunca lanza. */
export function loadModelRef(): ModelRef | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const path = s.getString(KEYS.modelPath);
    const name = s.getString(KEYS.modelName);
    const sizeBytes = s.getNumber(KEYS.modelSizeBytes);
    if (!path || !name) {
      return null;
    }
    return {path, name, sizeBytes: sizeBytes ?? 0};
  } catch {
    return null;
  }
}

export function saveModelRef(ref: ModelRef): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.modelPath, ref.path);
    s.set(KEYS.modelName, ref.name);
    s.set(KEYS.modelSizeBytes, ref.sizeBytes);
  } catch {
    // Nada que hacer.
  }
}

export function clearModelRef(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.modelPath);
    s.remove(KEYS.modelName);
    s.remove(KEYS.modelSizeBytes);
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
        typeof prompt === 'string' && prompt.length > 0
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

/** Escribe los tres ajustes juntos. Nunca lanza. */
export function saveSettings(settings: Settings): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.settingsTemperature, settings.temperature);
    s.set(
      KEYS.settingsSystemPrompt,
      settings.systemPrompt.slice(0, MAX_PROMPT_CHARS),
    );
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
