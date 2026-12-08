/**
 * WebSearchService
 *
 * Busca en la web para el comando [BUSCAR:…] y devuelve los tres primeros
 * resultados (título, sitio y resumen).
 *
 * Sin clave no hay API: se lee el HTML de un buscador. Va primero Brave y,
 * si falla, DuckDuckGo. Desde una IP móvil compartida DuckDuckGo responde casi
 * siempre con su página anti-bots (HTTP 202), y antes eso se leía como "sin
 * resultados": el modelo contestaba que no había encontrado nada, o que no
 * tenía acceso a internet. Ahora un bloqueo es un fallo y se dice como tal.
 *
 * Nunca lanza: cualquier problema acaba en un `SearchOutcome` de tipo
 * 'failed' con un motivo legible.
 */

export interface SearchItem {
  title: string;
  /** Nombre del sitio, si el buscador lo da. */
  source?: string;
  snippet: string;
}

/** Quién respondió. */
export type SearchVia = 'brave' | 'duckduckgo';

export type SearchOutcome =
  | {kind: 'results'; query: string; via: SearchVia; items: SearchItem[]}
  /** El buscador respondió bien y no encontró nada. */
  | {kind: 'empty'; query: string}
  /** Ningún buscador respondió con una página de resultados. */
  | {kind: 'failed'; query: string; reason: string};

const MAX_RESULTS = 3;
const MAX_SNIPPET = 280;
/** Por fuente: sin respuesta en este tiempo se pasa a la siguiente. */
const TIMEOUT_MS = 10_000;

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const HEADERS = {
  'User-Agent': USER_AGENT,
  Accept: 'text/html',
  'Accept-Language': 'es-CL,es;q=0.9,en;q=0.5',
};

/* ─── HTML ─── */

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

/** Texto plano de un trozo de HTML, en una línea. */
export function clean(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
}

/* ─── Brave ─── */

/**
 * Cada resultado web de search.brave.com es un bloque con
 * `data-type="web"`: título en `search-snippet-title`, sitio en la primera
 * línea del encabezado y resumen en `content`. El resumen empieza con la
 * fecha ("hace 12 horas - …"), que se conserva: le dice al modelo qué tan
 * reciente es.
 */
export function parseBrave(html: string): SearchItem[] {
  const items: SearchItem[] = [];
  for (const block of html.split('data-type="web"').slice(1)) {
    const title = block.match(/search-snippet-title[^>]*>([\s\S]*?)<\/div>/);
    if (!title) {
      continue;
    }
    const source = block.match(
      /desktop-small-semibold t-secondary text-ellipsis">([\s\S]*?)<\/div>/,
    );
    const content = block.match(/<div class="content [^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const item: SearchItem = {
      title: clean(title[1]),
      snippet: cut(content ? clean(content[1]) : '', MAX_SNIPPET),
    };
    const site = source ? clean(source[1]) : '';
    if (site) {
      item.source = site;
    }
    if (item.title) {
      items.push(item);
    }
    if (items.length === MAX_RESULTS) {
      break;
    }
  }
  return items;
}

/* ─── DuckDuckGo ─── */

export function parseDuckDuckGo(html: string): SearchItem[] {
  const titleRe = /class="result__a"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe = /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div|span)>/gi;
  const titles: string[] = [];
  const snippets: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = titleRe.exec(html)) !== null && titles.length < MAX_RESULTS) {
    const t = clean(m[1]);
    if (t) {
      titles.push(t);
    }
  }
  while ((m = snippetRe.exec(html)) !== null && snippets.length < MAX_RESULTS) {
    const s = clean(m[1]);
    if (s) {
      snippets.push(s);
    }
  }
  return titles.map((title, i) => ({
    title,
    snippet: cut(snippets[i] ?? '', MAX_SNIPPET),
  }));
}

/** La página anti-bots: llega con 202, o con 200 y el modal de "anomalía". */
function isDuckDuckGoBlock(status: number, html: string): boolean {
  return status === 202 || html.includes('anomaly-modal');
}

/* ─── Peticiones ─── */

/** Lo que devuelve una fuente: resultados, nada, o un motivo de fallo. */
type SourceResult =
  | {kind: 'results'; items: SearchItem[]}
  | {kind: 'empty'}
  | {kind: 'failed'; reason: string};

async function fetchText(
  url: string,
  init: RequestInit,
): Promise<{status: number; text: string} | {error: string}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const resp = await fetch(url, {...init, signal: controller.signal});
    return {status: resp.status, text: await resp.text()};
  } catch {
    return {
      error: controller.signal.aborted
        ? 'el buscador no respondió a tiempo'
        : 'no hay conexión a internet',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function searchBrave(query: string): Promise<SourceResult> {
  const url = `https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`;
  const resp = await fetchText(url, {method: 'GET', headers: HEADERS});
  if ('error' in resp) {
    return {kind: 'failed', reason: resp.error};
  }
  if (resp.status === 429) {
    return {kind: 'failed', reason: 'el buscador limitó las consultas'};
  }
  if (resp.status < 200 || resp.status >= 300) {
    return {kind: 'failed', reason: `el buscador respondió ${resp.status}`};
  }
  const items = parseBrave(resp.text);
  if (items.length > 0) {
    return {kind: 'results', items};
  }
  // Una página de resultados sin bloques web es "nada encontrado"; cualquier
  // otra cosa (un captcha, un cambio de diseño) no lo es.
  return resp.text.includes('id="results"') || resp.text.includes('mixed-main')
    ? {kind: 'empty'}
    : {kind: 'failed', reason: 'el buscador no devolvió una página de resultados'};
}

async function searchDuckDuckGo(query: string): Promise<SourceResult> {
  const resp = await fetchText('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: {...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded'},
    body: `q=${encodeURIComponent(query)}`,
  });
  if ('error' in resp) {
    return {kind: 'failed', reason: resp.error};
  }
  if (isDuckDuckGoBlock(resp.status, resp.text)) {
    return {kind: 'failed', reason: 'el buscador bloqueó la consulta'};
  }
  if (resp.status < 200 || resp.status >= 300) {
    return {kind: 'failed', reason: `el buscador respondió ${resp.status}`};
  }
  const items = parseDuckDuckGo(resp.text);
  return items.length > 0 ? {kind: 'results', items} : {kind: 'empty'};
}

const SOURCES: ReadonlyArray<[SearchVia, (q: string) => Promise<SourceResult>]> = [
  ['brave', searchBrave],
  ['duckduckgo', searchDuckDuckGo],
];

/**
 * Prueba las fuentes en orden hasta que una traiga resultados. Si alguna
 * respondió bien sin encontrar nada, eso es lo que se informa; si todas
 * fallaron, el motivo del último fallo.
 */
export async function buscar(query: string): Promise<SearchOutcome> {
  let empty = false;
  let reason = 'no se pudo buscar';
  for (const [via, search] of SOURCES) {
    let result: SourceResult;
    try {
      result = await search(query);
    } catch {
      result = {kind: 'failed', reason: 'no se pudo buscar'};
    }
    if (result.kind === 'results') {
      return {kind: 'results', query, via, items: result.items};
    }
    if (result.kind === 'empty') {
      empty = true;
    } else {
      reason = result.reason;
    }
  }
  return empty ? {kind: 'empty', query} : {kind: 'failed', query, reason};
}

/* ─── Para el modelo ─── */

/** El mensaje que vuelve al modelo con lo que trajo la búsqueda. */
export function formatForModel(outcome: SearchOutcome): string {
  switch (outcome.kind) {
    case 'results':
      return (
        '[RESULTADO WEB] ' +
        outcome.items
          .map(
            r =>
              `Título: ${r.title}${r.source ? ` (${r.source})` : ''} | Resumen: ${r.snippet}`,
          )
          .join(' // ')
      );
    case 'empty':
      return `[RESULTADO WEB] Sin resultados para: ${outcome.query}`;
    case 'failed':
      return `[RESULTADO WEB] La búsqueda falló: ${outcome.reason}`;
  }
}

/** Busca y devuelve el mensaje para el modelo. Nunca lanza. */
export async function ejecutarBusqueda(query: string): Promise<string> {
  return formatForModel(await buscar(query.trim()));
}
