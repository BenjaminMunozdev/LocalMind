/**
 * search
 *
 * La búsqueda web: decidir si una pregunta necesita datos frescos
 * (freshness), detectar el [BUSCAR:…] del modelo (CommandInterceptor),
 * buscar y leer páginas (service, youcom, webPage), los avisos que ve el
 * usuario (notices) y lo que el turno decide sobre la búsqueda (turn).
 */

export * from './service';
export {freshQuery, needsFreshData} from './freshness';
export {CommandInterceptor} from './CommandInterceptor';
export * from './notices';
export * from './turn';
