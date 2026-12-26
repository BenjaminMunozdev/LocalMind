/**
 * chats/store
 *
 * Crear, abrir, guardar y borrar conversaciones. Nada de aquí lanza nunca:
 * si el almacén no abre o el JSON no valida, se devuelve lo vacío.
 *
 * - `blocks` (transcript de UI) y `messages` (contexto del LLM) viven en una
 *   sola clave y se escriben juntos, para que no puedan desincronizarse.
 * - Cada conversación es una clave suya (`chat.session.<id>`) y un índice
 *   aparte guarda solo metadatos, para que arrancar la app lea una
 *   conversación y no el historial entero.
 * - El system prompt no se guarda con la conversación: ver lib/prompt.
 */

import {KEYS} from '../storage/kv';
import {ready} from '../storage/schema';
import {
  EMPTY_INDEX,
  MAX_SESSIONS,
  MAX_TOTAL_BYTES,
  enforceBudget,
  isStoredBlock,
  isStoredMessage,
  newSessionId,
  readIndex,
  trimToBudget,
  utf8Length,
  writeIndex,
  titleOf,
  imagesOf,
  endsCut,
  type ChatIndex,
  type ChatState,
  type SessionMeta,
  type SessionOrigin,
  type StoredBlock,
  type StoredMessage,
} from './format';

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
 * Una conversación sin mensajes no se indexa: «nueva» (y abrir la app) abre
 * uno de estos huecos, y hasta el primer turno no hay nada que guardar. Los
 * avisos del sistema solos («modelo cargado») no cuentan como conversación.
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

    if (persistable.length === 0) {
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
      ...(previous?.favorite ? {favorite: true} : {}),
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

/**
 * Al arrancar la app: empieza una conversación nueva y la anterior queda en
 * el historial. Salvo que Android cerrara la app mientras el modelo escribía:
 * entonces sigue abierta, para ver lo que alcanzó a escribir. Nunca lanza.
 */
export function startLaunchSession(): void {
  const saved = loadChatState();
  if (saved && endsCut(saved.blocks)) {
    return;
  }
  startNewSession();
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

/**
 * Marca o desmarca una conversación como favorita. No cambia su fecha: marcar
 * no es usarla. Devuelve el índice resultante. Nunca lanza.
 */
export function setSessionFavorite(id: string, favorite: boolean): ChatIndex {
  const s = ready();
  if (!s) {
    return {...EMPTY_INDEX};
  }
  try {
    const index = readIndex(s);
    const next = {
      ...index,
      sessions: index.sessions.map(m => {
        if (m.id !== id) {
          return m;
        }
        const meta: SessionMeta = {...m};
        if (favorite) {
          meta.favorite = true;
        } else {
          delete meta.favorite;
        }
        return meta;
      }),
    };
    writeIndex(s, next);
    return next;
  } catch {
    return loadIndex();
  }
}

/**
 * Suma una conversación importada, sin tocar las que hay: si ya está no se
 * reemplaza, y si no cabe en el tope no entra.
 */
export function addSession(meta: SessionMeta, json: string): 'added' | 'repeated' | 'full' | 'failed' {
  const s = ready();
  if (!s) {
    return 'failed';
  }
  try {
    const index = readIndex(s);
    if (index.sessions.some(m => m.id === meta.id)) {
      return 'repeated';
    }
    const total = index.sessions.reduce((sum, m) => sum + m.bytes, meta.bytes);
    if (index.sessions.length >= MAX_SESSIONS || total > MAX_TOTAL_BYTES) {
      return 'full';
    }
    // La abierta y todavía vacía no está en el índice: con su mismo id, el
    // próximo guardado pisaría la importada.
    const id = s.getString(KEYS.chatCurrent) === meta.id ? newSessionId() : meta.id;
    s.set(KEYS.chatSession + id, json);
    writeIndex(s, {...index, sessions: [...index.sessions, {...meta, id}]});
    return 'added';
  } catch {
    return 'failed';
  }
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

/** Si la conversación con ese id ya salió del dispositivo, según el índice. */
export function leftDeviceOf(sessionId: string): boolean {
  return (
    loadIndex().sessions.find(m => m.id === sessionId)?.leftDevice === true
  );
}

/**
 * Imágenes que todavía usa alguna conversación guardada (la abierta incluida).
 * Lee todas las conversaciones: el historial completo cabe en 2 MB. Nunca
 * lanza; si el almacén no abre, devuelve null, para que nadie lo tome como
 * «ninguna imagen en uso» y borre de más.
 */
export function imagesInUse(): Set<string> | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const ids = new Set(readIndex(s).sessions.map(m => m.id));
    const current = s.getString(KEYS.chatCurrent);
    if (current) {
      ids.add(current);
    }
    const inUse = new Set<string>();
    for (const id of ids) {
      for (const path of imagesOf(loadSession(id)?.blocks ?? [])) {
        inUse.add(path);
      }
    }
    return inUse;
  } catch {
    return null;
  }
}
