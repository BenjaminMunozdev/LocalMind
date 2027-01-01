/**
 * storage/memory
 *
 * La memoria del usuario: datos cortos que el modelo recibe en cada
 * conversación («me llamo Ana», «respóndeme corto»). Los escribe el usuario
 * o el modelo con [RECORDAR:…], y el usuario los ve, edita y borra.
 *
 * De fábrica solo la ven los modelos locales: mandarla a un proveedor
 * remoto pide permiso aparte (`remote`).
 */

import {forgetPrepared} from '../engines/prepared';
import {KEYS} from './kv';
import {ready} from './schema';

/** Topes: cada dato viaja en cada mensaje y gasta ventana de contexto. */
export const MAX_MEMORY_ITEMS = 30;
export const MAX_MEMORY_ITEM_CHARS = 200;
export const MAX_MEMORY_CHARS = 2000;

export interface MemoryItem {
  id: string;
  text: string;
  /** Quién lo guardó. */
  by: 'usuario' | 'ia';
  createdAt: number;
}

export interface Memory {
  items: MemoryItem[];
  /** Usar la memoria en las conversaciones. */
  enabled: boolean;
  /** El modelo puede guardar datos solo, con [RECORDAR:…]. */
  autoSave: boolean;
  /** También con proveedores remotos; el usuario lo aceptó con su aviso. */
  remote: boolean;
}

export const DEFAULT_MEMORY: Memory = {items: [], enabled: true, autoSave: true, remote: false};

function isItem(v: unknown): v is MemoryItem {
  const i = v as Record<string, unknown> | null;
  return (
    typeof i === 'object' &&
    i !== null &&
    typeof i.id === 'string' &&
    typeof i.text === 'string' &&
    (i.by === 'usuario' || i.by === 'ia') &&
    typeof i.createdAt === 'number'
  );
}

/** Nunca lanza: si no hay o no valida, la de fábrica. */
export function loadMemory(): Memory {
  const s = ready();
  if (!s) {
    return DEFAULT_MEMORY;
  }
  try {
    const raw = s.getString(KEYS.memory);
    if (!raw) {
      return DEFAULT_MEMORY;
    }
    const m = JSON.parse(raw) as Record<string, unknown>;
    const flag = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
    return {
      items: Array.isArray(m.items) ? m.items.filter(isItem).slice(0, MAX_MEMORY_ITEMS) : [],
      enabled: flag(m.enabled, DEFAULT_MEMORY.enabled),
      autoSave: flag(m.autoSave, DEFAULT_MEMORY.autoSave),
      remote: flag(m.remote, DEFAULT_MEMORY.remote),
    };
  } catch {
    return DEFAULT_MEMORY;
  }
}

function save(memory: Memory): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.memory, JSON.stringify(memory));
    // Lleva la memoria de antes: un dato borrado no puede quedar ahí.
    forgetPrepared();
  } catch {
    // Sin guardar, sigue la de antes.
  }
}

export function saveMemorySwitches(
  change: Partial<Pick<Memory, 'enabled' | 'autoSave' | 'remote'>>,
): Memory {
  const next = {...loadMemory(), ...change};
  save(next);
  return next;
}

const totalChars = (items: MemoryItem[]) => items.reduce((n, i) => n + i.text.length, 0);

/** «user asks to be called Ana» sí es un dato: solo se descarta preguntar por algo. */
const NOTHING_NEW =
  /^(?:(?:none|null|n\/a)\.?$|(?:the )?user (?:is asking|asks|asked) (?:about|what|who|when|where|why|how|if|whether)\b)/i;

/** Por qué no se pudo guardar un dato, o null si se guardó. */
export type MemoryRefusal = 'vacío' | 'repetido' | 'lleno';

/**
 * Agrega un dato. Lo recorta a su tope; si ya está (sin importar
 * mayúsculas) o la memoria se llenó, no lo agrega.
 */
export function addMemoryItem(
  text: string,
  by: MemoryItem['by'],
  now = Date.now(),
): MemoryRefusal | null {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_ITEM_CHARS);
  // Sin nada que guardar, Gemma E2B a veces escribe [REMEMBER: None] o describe la pregunta.
  if (!clean || (by === 'ia' && NOTHING_NEW.test(clean))) {
    return 'vacío';
  }
  const memory = loadMemory();
  if (memory.items.some(i => i.text.toLowerCase() === clean.toLowerCase())) {
    return 'repetido';
  }
  if (
    memory.items.length >= MAX_MEMORY_ITEMS ||
    totalChars(memory.items) + clean.length > MAX_MEMORY_CHARS
  ) {
    return 'lleno';
  }
  const item: MemoryItem = {id: `${now.toString(36)}-${memory.items.length}`, text: clean, by, createdAt: now};
  save({...memory, items: [...memory.items, item]});
  return null;
}

/** Cambia el texto de un dato; vacío lo borra. */
export function editMemoryItem(id: string, text: string): void {
  const memory = loadMemory();
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_ITEM_CHARS);
  save({
    ...memory,
    items: clean
      ? memory.items.map(i => (i.id === id ? {...i, text: clean} : i))
      : memory.items.filter(i => i.id !== id),
  });
}

export function removeMemoryItem(id: string): void {
  const memory = loadMemory();
  save({...memory, items: memory.items.filter(i => i.id !== id)});
}

export function memoryChars(memory: Memory): number {
  return totalChars(memory.items);
}
