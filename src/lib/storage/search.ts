/** storage/search: la API de búsqueda elegida en ajustes. */

import {KEYS} from './kv';
import {ready} from './schema';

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
