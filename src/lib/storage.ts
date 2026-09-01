/**
 * storage
 *
 * Persistencia local sobre MMKV. Un único punto de lectura y escritura para
 * el modelo seleccionado y el estado del chat.
 *
 * Reglas:
 * - Nada de aquí lanza nunca. Si el almacén no abre, si falta el esquema o si
 *   el JSON no valida, se devuelve el estado por defecto y se arranca limpio.
 * - El system prompt NO se persiste: se reinyecta desde la constante del hook,
 *   así se puede cambiar sin migrar datos guardados.
 * - `blocks` (transcript de UI) y `messages` (contexto del LLM) viven en una
 *   sola clave y se escriben juntos, para que no puedan desincronizarse.
 */

import {createMMKV} from 'react-native-mmkv';

/* ─── Esquema ─── */

export const SCHEMA_VERSION = 1;

const KEYS = {
  schemaVersion: 'schemaVersion',
  modelPath: 'model.path',
  modelName: 'model.name',
  modelSizeBytes: 'model.sizeBytes',
  chatState: 'chat.state',
  chatUpdatedAt: 'chat.updatedAt',
} as const;

/** Tope híbrido: se descartan los bloques más antiguos hasta cumplir ambos. */
export const MAX_BLOCKS = 200;
export const MAX_STATE_BYTES = 256 * 1024;

/* ─── Tipos persistidos ─── */

export interface StoredBlock {
  id: string;
  kind: 'user' | 'text' | 'system';
  text: string;
  level?: 'info' | 'error' | 'success';
}

export interface StoredMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatState {
  blocks: StoredBlock[];
  messages: StoredMessage[];
}

export interface ModelRef {
  path: string;
  name: string;
  sizeBytes: number;
}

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
 * Migración. Solo existe la versión 1, así que cualquier otra cosa
 * (ausente, o de una versión desconocida) se descarta y se arranca limpio.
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
  if (version !== undefined || s.getAllKeys().length > 0) {
    s.clearAll();
  }
  s.set(KEYS.schemaVersion, SCHEMA_VERSION);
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
  if (b.kind !== 'user' && b.kind !== 'text' && b.kind !== 'system') {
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

/** Estado del chat guardado, o null si no hay nada válido. Nunca lanza. */
export function loadChatState(): ChatState | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.chatState);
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
    // JSON corrupto: se descarta el chat, no la instalación entera.
    clearChatState();
    return null;
  }
}

/**
 * Escribe blocks y messages en una sola clave, aplicando el tope.
 * Devuelve los bloques que realmente se guardaron.
 */
export function saveChatState(
  blocks: StoredBlock[],
  messages: StoredMessage[],
): StoredBlock[] {
  const s = ready();
  if (!s) {
    return blocks;
  }
  try {
    // El system prompt se reinyecta al cargar, no se guarda.
    const persistable = messages.filter(m => m.role !== 'system');
    const {json, blocks: kept} = trimToBudget({blocks, messages: persistable});
    s.set(KEYS.chatState, json);
    s.set(KEYS.chatUpdatedAt, Date.now());
    return kept;
  } catch {
    return blocks;
  }
}

export function clearChatState(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.chatState);
    s.remove(KEYS.chatUpdatedAt);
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
