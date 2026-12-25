/**
 * storage
 *
 * Persistencia local sobre MMKV, salvo las conversaciones, que viven en
 * lib/chats. Nada de aquí lanza nunca: si el almacén no abre o el JSON no
 * valida, se devuelve lo de fábrica.
 *
 * - kv: el almacén y sus claves.
 * - schema: abrirlo migrado (`ready`).
 * - models, settings, providers, search, memory: lo de cada área.
 */

export {SCHEMA_VERSION} from './kv';
export {resetAll} from './schema';
export * from './models';
export * from './settings';
export * from './providers';
export * from './search';
export * from './memory';
