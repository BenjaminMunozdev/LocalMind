/**
 * WebSearchService
 *
 * Fetches DuckDuckGo HTML-lite, extracts the top 3 organic results
 * (title + snippet), and returns them as a single string capped at 500 chars.
 */

const DDG_URL = 'https://html.duckduckgo.com/html/';
const MAX_RESULTS = 3;
const MAX_LENGTH = 500;

/* ─── HTML helpers ─── */

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '');
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function clean(html: string): string {
  return decodeEntities(stripTags(html))
    .replace(/\s+/g, ' ')
    .trim();
}

/* ─── Extraction ─── */

interface SearchResult {
  title: string;
  snippet: string;
}

function extractResults(html: string): SearchResult[] {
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

  const results: SearchResult[] = [];
  const count = Math.min(titles.length, MAX_RESULTS);
  for (let i = 0; i < count; i++) {
    results.push({
      title: titles[i],
      snippet: snippets[i] || '',
    });
  }
  return results;
}

/* ─── Public API ─── */

export async function ejecutarBusqueda(query: string): Promise<string> {
  try {
    const url = `${DDG_URL}?q=${encodeURIComponent(query)}`;

    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html',
        'Accept-Language': 'es,en;q=0.5',
      },
    });

    if (!resp.ok) {
      return `[RESULTADO WEB] Error: HTTP ${resp.status}`;
    }

    const html = await resp.text();
    const results = extractResults(html);

    if (results.length === 0) {
      return `[RESULTADO WEB] Sin resultados para: ${query}`;
    }

    const entries = results.map(
      r => `Título: ${r.title} | Resumen: ${r.snippet}`,
    );

    let output = '[RESULTADO WEB] ' + entries.join(' // ');

    if (output.length > MAX_LENGTH) {
      output = output.slice(0, MAX_LENGTH - 1) + '…';
    }

    return output;
  } catch (err: any) {
    return (
      '[RESULTADO WEB] Error de red: ' + (err?.message || 'conexión fallida')
    );
  }
}
