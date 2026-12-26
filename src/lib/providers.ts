/**
 * providers
 *
 * Proveedores remotos: lo que ve y edita el usuario en Ajustes. Junta tres
 * piezas que por separado no saben nada unas de otras —el almacén (MMKV, sin
 * secretos), las claves cifradas (Keystore) y el cliente HTTP— y es el único
 * sitio que las coordina, para que el orden de las escrituras no dependa de
 * cada pantalla.
 *
 * Aquí no hay nada específico de ningún proveedor. Los atajos solo rellenan
 * dos campos de texto.
 */

import {
  listModels,
  normalizeBaseUrl,
  type ProviderConfig,
  type RemoteModelInfo,
} from './openai/client';
import {ProviderError} from './openai/errors';
import {
  checkSecret,
  deleteSecret,
  readSecret,
  saveSecret,
  type SecretState,
} from './secrets';
import type {ProviderTag} from './chats';
import {
  clearCatalog,
  loadCatalog,
  loadProvider,
  loadProviders,
  MAX_PROVIDER_NAME,
  MAX_PROVIDERS,
  newProviderId,
  removeProvider,
  upsertProvider,
  type ActiveModel,
  type StoredProvider,
} from './storage';
import {tr} from './i18n';

/* ─── Atajos ─── */

export interface ProviderPreset {
  name: string;
  baseUrl: string;
  needsKey: boolean;
  /** Lo que hay que completar a mano, si algo. */
  hint?: string;
}

/**
 * URLs base de proveedores conocidos que hablan el protocolo de OpenAI. Son
 * texto que se copia al formulario, no integraciones: cualquier otro entra
 * igual escribiendo su URL.
 */
export const providerPresets = (): readonly ProviderPreset[] => [
  {name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true},
  {name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true},
  {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    needsKey: true,
  },
  {
    name: 'ollama',
    baseUrl: 'https://',
    needsKey: false,
    // Solo HTTPS: un Ollama en casa entra por un túnel con certificado.
    hint: tr('proveedor.tu_equipo_en_tailscale_https'),
  },
];

/* ─── Clave ─── */

/** El secreto de un proveedor se guarda con este id en el almacén cifrado. */
export function secretIdFor(providerId: string): string {
  return `provider.${providerId}`;
}

export type KeyState =
  /** El proveedor no pide clave. */
  | 'none'
  /** Guardada y se descifra. */
  | 'ok'
  /**
   * Debería tenerla y no está: lo normal tras pasar los datos a otro
   * dispositivo, porque las claves no viajan y la lista de proveedores sí.
   */
  | 'lost'
  /** Está, pero ya no se puede abrir. */
  | 'unreadable'
  /** No hay almacén cifrado en este dispositivo. */
  | 'unavailable';

/** Estado de la clave sin traerla a JS. Nunca lanza. */
export async function keyStateOf(provider: StoredProvider): Promise<KeyState> {
  if (!provider.hasKey) {
    return 'none';
  }
  const state: SecretState = await checkSecret(secretIdFor(provider.id));
  return state === 'absent' ? 'lost' : state;
}

/** Cómo se lee cada estado en una fila de Ajustes. */
export function keyStateLabel(state: KeyState): string {
  switch (state) {
    case 'none':
      return tr('comun.sin_clave');
    case 'ok':
      return tr('proveedor.clave_guardada');
    case 'lost':
      return tr('proveedor.clave_perdida_vuelve_a_introducirla');
    case 'unreadable':
      return tr('comun.clave_ilegible_vuelve_a_introducirla');
    case 'unavailable':
      return tr('comun.sin_almacen_cifrado_en_este');
  }
}

/** True si el proveedor no puede usarse hasta que se vuelva a poner la clave. */
export function keyNeedsAttention(state: KeyState): boolean {
  return state === 'lost' || state === 'unreadable' || state === 'unavailable';
}

/* ─── Borrador ─── */

/** Qué hacer con la clave al guardar. */
export type KeyChange =
  /** Dejar la que hay. Solo tiene sentido para un proveedor que ya existe. */
  | {kind: 'keep'}
  /** Guardar esta, sustituyendo la anterior si la había. */
  | {kind: 'set'; value: string}
  /** El proveedor no pide clave: si había una, se borra. */
  | {kind: 'none'};

export interface ProviderDraft {
  /** Ausente para uno nuevo. */
  id?: string;
  name: string;
  baseUrl: string;
  key: KeyChange;
}

export type DraftField = 'name' | 'baseUrl' | 'key' | 'limit';

/** Un campo del formulario no vale. El mensaje se enseña junto a ese campo. */
export class DraftError extends Error {
  readonly field: DraftField;
  constructor(field: DraftField, message: string) {
    super(message);
    this.name = 'DraftError';
    this.field = field;
  }
}

/**
 * Valida y normaliza. Devuelve nombre y URL listos para guardar, o lanza un
 * DraftError que dice qué campo arreglar.
 */
export function validateDraft(
  draft: ProviderDraft,
  others: readonly StoredProvider[] = loadProviders(),
): {name: string; baseUrl: string} {
  const name = draft.name.trim();
  if (!name) {
    throw new DraftError('name', tr('proveedor.ponle_un_nombre'));
  }
  if (name.length > MAX_PROVIDER_NAME) {
    throw new DraftError('name', tr('proveedor.como_mucho_caracteres', {max: MAX_PROVIDER_NAME}));
  }
  const taken = others.some(
    p => p.id !== draft.id && p.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw new DraftError('name', tr('proveedor.ya_hay_un_proveedor_con'));
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(draft.baseUrl);
  } catch (err) {
    throw new DraftError(
      'baseUrl',
      err instanceof ProviderError ? err.message : tr('comun.la_url_base_no_es'),
    );
  }

  if (draft.key.kind === 'set' && !draft.key.value.trim()) {
    throw new DraftError('key', tr('proveedor.pega_la_clave_o_marca'));
  }
  if (draft.key.kind === 'keep' && !draft.id) {
    throw new DraftError('key', tr('proveedor.pega_la_clave_o_marca'));
  }
  if (!draft.id && others.length >= MAX_PROVIDERS) {
    throw new DraftError('limit', tr('proveedor.como_mucho_proveedores', {max: MAX_PROVIDERS}));
  }
  return {name, baseUrl};
}

/* ─── Guardar y borrar ─── */

/**
 * Guarda un proveedor. La clave va primero: si el Keystore falla, no queda un
 * proveedor que dice llevar una clave que no existe. Lanza DraftError si un
 * campo no vale, o SecretStoreError si la clave no se pudo guardar o borrar.
 */
export async function saveProvider(draft: ProviderDraft): Promise<StoredProvider> {
  const {name, baseUrl} = validateDraft(draft);
  const existing = draft.id ? loadProvider(draft.id) : null;
  const id = existing?.id ?? newProviderId();
  const secretId = secretIdFor(id);

  let hasKey: boolean;
  if (draft.key.kind === 'set') {
    await saveSecret(secretId, draft.key.value.trim());
    hasKey = true;
  } else if (draft.key.kind === 'none') {
    if (existing?.hasKey) {
      await deleteSecret(secretId);
    }
    hasKey = false;
  } else {
    hasKey = existing?.hasKey ?? false;
  }

  const provider: StoredProvider = {
    id,
    name,
    baseUrl,
    hasKey,
    createdAt: existing?.createdAt ?? Date.now(),
  };
  if (!upsertProvider(provider)) {
    // La clave recién guardada de un proveedor que no llegó a existir no
    // debe quedarse huérfana en el Keystore.
    if (!existing && draft.key.kind === 'set') {
      await deleteSecret(secretId).catch(() => {});
    }
    throw new DraftError('limit', tr('proveedor.no_se_pudo_guardar_el'));
  }
  // La lista de modelos es de la URL: otra URL, otra lista. Los favoritos
  // se quedan, porque cambiar la URL suele ser corregir una errata.
  if (existing && existing.baseUrl !== baseUrl) {
    clearCatalog(id);
  }
  return provider;
}

/**
 * Borra el proveedor con su clave, sus favoritos y su catálogo. La clave va
 * primero: si no se puede borrar, el proveedor se queda y se dice, en vez de
 * dejar un secreto huérfano que el usuario cree borrado.
 */
export async function deleteProvider(id: string): Promise<void> {
  const provider = loadProvider(id);
  if (provider?.hasKey) {
    await deleteSecret(secretIdFor(id));
  }
  removeProvider(id);
}

/* ─── Uso ─── */

/**
 * La configuración con la que hablar con un proveedor, clave incluida. Es el
 * único sitio por el que la clave entra en JS para firmar peticiones; quien
 * la pide no debe guardarla.
 */
export async function resolveProviderConfig(id: string): Promise<ProviderConfig> {
  const provider = loadProvider(id);
  if (!provider) {
    throw new ProviderError('config', tr('comun.ese_proveedor_ya_no_existe'));
  }
  if (!provider.hasKey) {
    return {name: provider.name, baseUrl: provider.baseUrl, apiKey: null};
  }
  const secret = await readSecret(secretIdFor(id));
  if (secret.state !== 'ok') {
    const state: KeyState = secret.state === 'absent' ? 'lost' : secret.state;
    throw new ProviderError(
      'config',
      tr('proveedor.en_ajustes', {nombre: provider.name, estado: keyStateLabel(state)}),
    );
  }
  return {name: provider.name, baseUrl: provider.baseUrl, apiKey: secret.value};
}

/**
 * Prueba un borrador sin guardarlo: pide `/models` con lo que hay en el
 * formulario. Con la clave sin tocar de un proveedor existente, usa la
 * guardada. Lanza DraftError o ProviderError.
 */
export async function probeProvider(
  draft: ProviderDraft,
  options: Parameters<typeof listModels>[1] = {},
): Promise<RemoteModelInfo[]> {
  const {name, baseUrl} = validateDraft(draft);
  let apiKey: string | null = null;
  if (draft.key.kind === 'set') {
    apiKey = draft.key.value.trim();
  } else if (draft.key.kind === 'keep' && draft.id) {
    apiKey = (await resolveProviderConfig(draft.id)).apiKey;
  }
  return listModels({name, baseUrl, apiKey}, options);
}

/**
 * Id de un modelo remoto tal como se enseña. Gemini lista los suyos como
 * `models/gemini-…`: el prefijo no dice nada al usuario y alarga la cabecera.
 * Solo es presentación: el id que se envía al proveedor no se toca.
 */
export function displayModelId(id: string): string {
  return id.startsWith('models/') ? id.slice('models/'.length) : id;
}

/** Host de la URL base, para la fila de Ajustes. */
export function hostOf(baseUrl: string): string {
  const match = baseUrl.match(/^https?:\/\/([^/?#]+)/i);
  return match ? match[1] : baseUrl;
}

/** Ventana del modelo según la última lista del proveedor; 0 si no se sabe. */
export function catalogContextOf(providerId: string, modelId: string): number {
  return (
    loadCatalog(providerId)?.models.find(m => m.id === modelId)
      ?.contextLength ?? 0
  );
}

/** Etiqueta de proveedor para el historial, con su nombre de ahora. */
export function providerTagOf(active: ActiveModel | null): ProviderTag | null {
  if (active?.kind !== 'remote') {
    return null;
  }
  const provider = loadProvider(active.providerId);
  return provider ? {id: provider.id, name: provider.name} : null;
}
