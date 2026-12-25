/**
 * Lee la página del mejor resultado y se queda con los párrafos que hablan
 * de lo que se buscó.
 *
 * Los resúmenes del buscador a menudo no traen el dato: "el dólar sube por
 * segundo día" sin la cifra. La página sí, pero entera son miles de tokens, y
 * un .gguf en CPU lee unos 11-17 tokens por segundo: cada 100 tokens de más
 * son unos 7 s antes de la respuesta. Así que la lee la app, no el modelo, y
 * al modelo le llega solo un trozo acotado.
 *
 * Primero You.com (you-extract) y, si falla, r.jina.ai: los dos sin clave y
 * devuelven la página ya en markdown. Nunca lanza.
 */

import {fetchText} from '../http';
import {callYou} from './youcom';

export interface PageExcerpt {
  url: string;
  /** Quién leyó la página. */
  via: 'you' | 'jina';
  text: string;
}

/** Leer la página no debe sumar más espera que una búsqueda. */
const PAGE_TIMEOUT_MS = 10_000;
/** Un párrafo largo se corta: mejor varios trozos con el dato que uno solo. */
const MAX_PASSAGE = 400;

/**
 * Palabras de la consulta que no dicen de qué trata: si cuentan, cualquier
 * párrafo con "hoy" o "del" parece relevante.
 */
const STOPWORDS = new Set(
  (
    'que del los las una uno unos unas por para con sin como cual cuales ' +
    'cuanto cuanta cuantos cuantas donde cuando quien hoy ayer este esta ' +
    'esto estos estas ese esa eso son fue ser hay mas muy sus the and for ' +
    'with what how when who are was today'
  ).split(' '),
);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function termsOf(query: string): string[] {
  const words = normalize(query).split(/[^a-z0-9ñ]+/);
  return [...new Set(words.filter(w => w.length >= 3 && !STOPWORDS.has(w)))];
}

/** Markdown a texto: sin imágenes, enlaces como su texto, sin adornos. */
function plain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/[ \t]+/g, ' ');
}

function cutPassage(text: string): string {
  if (text.length <= MAX_PASSAGE) {
    return text;
  }
  const head = text.slice(0, MAX_PASSAGE);
  const space = head.lastIndexOf(' ');
  return `${(space > MAX_PASSAGE * 0.6 ? head.slice(0, space) : head).trim()}…`;
}

/**
 * Los párrafos que más palabras de la consulta nombran, con preferencia por
 * los que traen cifras, en el orden de la página y hasta `maxChars`. Solo los
 * que están cerca del mejor: medido con "dólar hoy chile", los que nombran
 * "dólar" y "Chile" sin una cifra eran explicaciones de qué es el tipo de
 * cambio, y llenaban el trozo. Vacío si ninguno habla del tema: un trozo
 * cualquiera solo distrae al modelo, y cada token cuesta en un .gguf.
 */
export function pickPassages(
  markdown: string,
  query: string,
  maxChars: number,
): string {
  const terms = termsOf(query);
  if (terms.length === 0 || maxChars <= 0) {
    return '';
  }
  const passages = plain(markdown)
    .split(/\n\s*\n|\n(?=\s*\|)|\n(?=\s*[-•]\s)/)
    .map(p => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(p => p.length >= 20);

  const scored = passages
    .map((text, index) => {
      const norm = normalize(text);
      const hits = terms.filter(t => norm.includes(t)).length;
      const score = hits === 0 ? 0 : hits + (/\d/.test(text) ? 2 : 0);
      return {text: cutPassage(text), index, score};
    })
    .filter(p => p.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const floor = scored.length > 0 ? scored[0].score - 1 : 0;

  const chosen: typeof scored = [];
  let used = 0;
  for (const p of scored) {
    if (p.score < floor) {
      break;
    }
    if (chosen.some(c => c.text === p.text)) {
      continue;
    }
    if (used + p.text.length > maxChars) {
      if (chosen.length === 0) {
        chosen.push({...p, text: p.text.slice(0, maxChars)});
      }
      break;
    }
    chosen.push(p);
    used += p.text.length + 1;
  }
  return chosen
    .sort((a, b) => a.index - b.index)
    .map(p => p.text)
    .join('\n');
}

/** El markdown de la página según You.com, o null. */
async function viaYou(url: string, trace?: string[]): Promise<string | null> {
  const call = await callYou(
    'you-extract',
    {url, formats: ['markdown'], timeout: Math.floor(PAGE_TIMEOUT_MS / 1000) - 1},
    PAGE_TIMEOUT_MS,
  );
  if (!call.ok) {
    trace?.push(`página you falló: ${call.reason}${call.detail ? ` (${call.detail})` : ''}`);
    return null;
  }
  try {
    const out = JSON.parse(call.text)?.output;
    const contents = out?.contents;
    const md = contents?.full_page?.markdown ?? contents?.markdown ?? out?.markdown;
    if (typeof md === 'string' && md.trim()) {
      return md;
    }
  } catch {
    // Cae al registro de abajo.
  }
  trace?.push('página you falló: sin texto');
  return null;
}

/** El markdown de la página según r.jina.ai, o null. */
async function viaJina(url: string, trace?: string[]): Promise<string | null> {
  const resp = await fetchText(
    `https://r.jina.ai/${url}`,
    {method: 'GET', headers: {Accept: 'text/plain'}},
    PAGE_TIMEOUT_MS,
  );
  if ('error' in resp) {
    trace?.push(`página jina falló: ${resp.error}`);
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    trace?.push(`página jina falló: respondió ${resp.status}`);
    return null;
  }
  // Antes del contenido vienen "Title:", "URL Source:" y compañía.
  const marker = resp.text.indexOf('Markdown Content:');
  const md = marker >= 0 ? resp.text.slice(marker + 'Markdown Content:'.length) : resp.text;
  return md.trim() ? md : null;
}

/**
 * Lee la página y devuelve el trozo que habla de la consulta, o null si no se
 * pudo leer o no trae nada del tema. Nunca lanza.
 */
export async function readPage(
  url: string,
  query: string,
  maxChars: number,
  trace?: string[],
): Promise<PageExcerpt | null> {
  if (maxChars <= 0 || !/^https?:\/\//i.test(url)) {
    return null;
  }
  const page = await firstMarkdown(url, trace);
  if (!page) {
    return null;
  }
  const text = pickPassages(page.md, query, maxChars);
  trace?.push(
    text
      ? `página ${page.via} ${text.length} car. de ${page.md.length}`
      : `página ${page.via} sin párrafos del tema`,
  );
  // Leída pero sin el tema: otra fuente traería la misma página.
  return text ? {url, via: page.via, text} : null;
}

/** La página en markdown, de la primera fuente que la lea. Nunca lanza. */
async function firstMarkdown(
  url: string,
  trace?: string[],
): Promise<{via: PageExcerpt['via']; md: string} | null> {
  try {
    for (const [via, read] of [
      ['you', viaYou],
      ['jina', viaJina],
    ] as const) {
      const md = await read(url, trace);
      if (md !== null) {
        return {via, md};
      }
    }
  } catch {
    trace?.push('página falló: error inesperado');
  }
  return null;
}

/** Un párrafo más corto suele ser menú, pie o botón, no el contenido. */
const MIN_BODY_PARAGRAPH = 40;

/**
 * El comienzo del contenido de la página, hasta `maxChars`: para resumir un
 * enlace no hay consulta con qué elegir párrafos, y lo principal va arriba.
 */
export function headOf(markdown: string, maxChars: number): string {
  const chosen: string[] = [];
  let used = 0;
  for (const raw of plain(markdown).split(/\n\s*\n/)) {
    const p = raw.replace(/\s*\n\s*/g, ' ').trim();
    if (p.length < MIN_BODY_PARAGRAPH) {
      continue;
    }
    if (used + p.length > maxChars) {
      chosen.push(cutAt(p, maxChars - used));
      break;
    }
    chosen.push(p);
    used += p.length + 1;
  }
  return chosen.filter(Boolean).join('\n');
}

function cutAt(text: string, max: number): string {
  if (max < MIN_BODY_PARAGRAPH) {
    return '';
  }
  const head = text.slice(0, max);
  const space = head.lastIndexOf(' ');
  return `${(space > max * 0.6 ? head.slice(0, space) : head).trim()}…`;
}

/**
 * Lee el enlace que mandó el usuario y devuelve el comienzo de su contenido,
 * o null si no se pudo leer o no trae texto. Nunca lanza.
 */
export async function readLink(
  url: string,
  maxChars: number,
  trace?: string[],
): Promise<PageExcerpt | null> {
  if (maxChars <= 0 || !/^https?:\/\//i.test(url)) {
    return null;
  }
  const page = await firstMarkdown(url, trace);
  if (!page) {
    return null;
  }
  const text = headOf(page.md, maxChars);
  trace?.push(
    text ? `enlace ${page.via} ${text.length} car. de ${page.md.length}` : `enlace ${page.via} sin texto`,
  );
  return text ? {url, via: page.via, text} : null;
}
