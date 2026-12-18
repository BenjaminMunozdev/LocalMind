/**
 * storage/schema
 *
 * El almacén listo para usar: abierto y migrado al esquema actual. Todo el
 * que lee o escribe pasa por `ready()`.
 */

import {getStore, KEYS, LEGACY_MODEL_KEYS, SCHEMA_VERSION, type Store} from './kv';
import type {ActiveModel} from './models';
import {
  isStoredBlock,
  newSessionId,
  readIndex,
  titleOf,
  utf8Length,
  writeIndex,
  type StoredBlock,
} from '../chats/format';

let schemaChecked = false;

function markSchemaChecked(): void {
  schemaChecked = true;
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
 * 6 → 7 rehace los títulos del historial: ahora saltan los saludos. Las
 * conversaciones y su fecha no se tocan.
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
  if (version === 4 || version === 5 || version === 6) {
    // La 5 solo añadió un ajuste con valor por defecto. La 6 junta el modelo
    // en una clave; el historial se queda tal cual, porque la etiqueta de
    // proveedor es opcional y una conversación sin ella es local.
    if (version !== 6) {
      adoptModelRef(s);
    }
    retitleSessions(s);
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    return;
  }
  if (version !== undefined || s.getAllKeys().length > 0) {
    s.clearAll();
  }
  s.set(KEYS.schemaVersion, SCHEMA_VERSION);
}

/**
 * 6 → 7: cada título se vuelve a sacar de sus mensajes. Una conversación
 * ilegible se queda con el que tenía.
 */
function retitleSessions(s: Store): void {
  const index = readIndex(s);
  if (index.sessions.length === 0) {
    return;
  }
  const sessions = index.sessions.map(meta => {
    try {
      const raw = s.getString(KEYS.chatSession + meta.id);
      if (!raw) {
        return meta;
      }
      const parsed = JSON.parse(raw) as {blocks?: unknown};
      const blocks = Array.isArray(parsed.blocks)
        ? parsed.blocks.filter(isStoredBlock)
        : [];
      return blocks.length > 0 ? {...meta, title: titleOf(blocks)} : meta;
    } catch {
      return meta;
    }
  });
  writeIndex(s, {...index, sessions});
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
export function ready(): Store | null {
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


/** Borra todo y reinstala el esquema. Para pruebas y para "empezar de cero". */
export function resetAll(): void {
  const s = getStore();
  if (!s) {
    return;
  }
  try {
    s.clearAll();
    s.set(KEYS.schemaVersion, SCHEMA_VERSION);
    markSchemaChecked();
  } catch {
    // Nada que hacer.
  }
}
