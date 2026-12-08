import {
  buscar,
  ejecutarBusqueda,
  parseBrave,
  parseDuckDuckGo,
} from '../src/lib/WebSearchService';

/** Un resultado con el marcado que usa search.brave.com. */
function braveResult(title: string, site: string, snippet: string): string {
  return (
    '<div class="snippet svelte-jmfu5f" data-pos="0" data-type="web" data-keynav="true">' +
    '<a href="/go/v1/x"><div class="site-name-content">' +
    `<div class="desktop-small-semibold t-secondary text-ellipsis">${site}</div></div>` +
    `<div class="title search-snippet-title line-clamp-2 svelte-14r20fy" title="${title}">${title}</div></a>` +
    '<div class="generic-snippet svelte-1cwdgg3"><div class="content desktop-default-regular t-primary">' +
    `<span class="t-secondary">hace 12 horas -</span> ${snippet}</div></div></div>`
  );
}

function bravePage(...results: string[]): string {
  return `<html><section id="mixed-main">${results.join('')}</section></html>`;
}

function ddgPage(...results: Array<[string, string]>): string {
  return results
    .map(
      ([t, s]) =>
        `<a class="result__a" href="#">${t}</a><a class="result__snippet">${s}</a>`,
    )
    .join('');
}

type Reply = {status: number; body: string} | Error;

/** fetch que contesta según el host, en el orden en que se le pide. */
function mockFetch(replies: {brave?: Reply; ddg?: Reply}) {
  const fn = jest.fn(async (url: string) => {
    const reply = url.includes('brave.com') ? replies.brave : replies.ddg;
    if (!reply) {
      throw new Error(`petición inesperada a ${url}`);
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return {status: reply.status, text: async () => reply.body};
  });
  (global as any).fetch = fn;
  return fn;
}

afterEach(() => {
  delete (global as any).fetch;
});

describe('parseBrave', () => {
  it('saca título, sitio y resumen con la fecha', () => {
    const items = parseBrave(
      bravePage(
        braveResult('Cobresal 1-0 Colo-Colo', 'AlAireLibre', '<strong>Cobresal venció</strong> 1-0'),
      ),
    );
    expect(items).toEqual([
      {
        title: 'Cobresal 1-0 Colo-Colo',
        source: 'AlAireLibre',
        snippet: 'hace 12 horas - Cobresal venció 1-0',
      },
    ]);
  });

  it('se queda con los tres primeros', () => {
    const page = bravePage(
      ...['a', 'b', 'c', 'd'].map(t => braveResult(t, 'sitio', 'texto')),
    );
    expect(parseBrave(page).map(i => i.title)).toEqual(['a', 'b', 'c']);
  });

  it('decodifica entidades', () => {
    const items = parseBrave(bravePage(braveResult('Pan &amp; vino', 'x', '&quot;rico&quot;')));
    expect(items[0].title).toBe('Pan & vino');
    expect(items[0].snippet).toContain('"rico"');
  });
});

describe('parseDuckDuckGo', () => {
  it('empareja títulos y resúmenes', () => {
    expect(parseDuckDuckGo(ddgPage(['T1', 'R1'], ['T2', 'R2']))).toEqual([
      {title: 'T1', snippet: 'R1'},
      {title: 'T2', snippet: 'R2'},
    ]);
  });
});

describe('buscar', () => {
  it('usa Brave si responde', async () => {
    const fetchMock = mockFetch({
      brave: {status: 200, body: bravePage(braveResult('T', 'S', 'R'))},
    });
    const out = await buscar('dólar hoy');
    expect(out).toMatchObject({kind: 'results', via: 'brave', query: 'dólar hoy'});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('q=d%C3%B3lar%20hoy');
  });

  it('pasa a DuckDuckGo si Brave limita las consultas', async () => {
    mockFetch({
      brave: {status: 429, body: ''},
      ddg: {status: 200, body: ddgPage(['T', 'R'])},
    });
    expect(await buscar('x')).toMatchObject({kind: 'results', via: 'duckduckgo'});
  });

  it('pasa a DuckDuckGo si Brave devuelve otra cosa que resultados', async () => {
    mockFetch({
      brave: {status: 200, body: '<html>captcha</html>'},
      ddg: {status: 200, body: ddgPage(['T', 'R'])},
    });
    expect(await buscar('x')).toMatchObject({kind: 'results', via: 'duckduckgo'});
  });

  it('la página anti-bots de DuckDuckGo es un fallo, no "sin resultados"', async () => {
    mockFetch({
      brave: {status: 429, body: ''},
      ddg: {status: 202, body: '<div class="anomaly-modal__mask"></div>'},
    });
    expect(await buscar('x')).toEqual({
      kind: 'failed',
      query: 'x',
      reason: 'el buscador bloqueó la consulta',
    });
  });

  it('sin red es un fallo que lo dice', async () => {
    mockFetch({brave: new Error('Network request failed'), ddg: new Error('Network request failed')});
    expect(await buscar('x')).toMatchObject({
      kind: 'failed',
      reason: 'no hay conexión a internet',
    });
  });

  it('es "sin resultados" si un buscador respondió bien sin encontrar nada', async () => {
    mockFetch({
      brave: {status: 200, body: bravePage()},
      ddg: {status: 202, body: ''},
    });
    expect(await buscar('x')).toEqual({kind: 'empty', query: 'x'});
  });
});

describe('ejecutarBusqueda', () => {
  it('nunca lanza', async () => {
    (global as any).fetch = () => {
      throw new Error('boom');
    };
    await expect(ejecutarBusqueda('x')).resolves.toContain('falló');
  });
});
