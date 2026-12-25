/**
 * storage/providers
 *
 * Proveedores remotos, sus modelos favoritos y la lista de modelos de cada
 * uno. Aquí no se guarda ningún secreto: las claves van cifradas al almacén
 * nativo (lib/secrets), y aquí solo queda si un proveedor lleva clave o no.
 */

import {KEYS, type Store} from './kv';
import {loadActiveModel} from './models';
import {ready} from './schema';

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
    s.set(KEYS.fallbacks, JSON.stringify(loadFallbacks().filter(f => f.providerId !== id)));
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

/* ─── Respaldo ─── */

/** Cuántos modelos de respaldo se prueban como mucho en un turno. */
export const MAX_FALLBACKS = 3;

/** En el orden en que se prueban. Nunca lanza. */
export function loadFallbacks(): FavoriteModel[] {
  const s = ready();
  if (!s) {
    return [];
  }
  return readJsonArray(s, KEYS.fallbacks, isFavorite).slice(0, MAX_FALLBACKS);
}

/** Lo agrega al final de la cadena, o lo quita. Pasado el tope, no agrega. */
export function setFallback(providerId: string, modelId: string, on: boolean): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    const rest = loadFallbacks().filter(
      f => !(f.providerId === providerId && f.modelId === modelId),
    );
    if (on && rest.length >= MAX_FALLBACKS) {
      return;
    }
    s.set(KEYS.fallbacks, JSON.stringify(on ? [...rest, {providerId, modelId}] : rest));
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
