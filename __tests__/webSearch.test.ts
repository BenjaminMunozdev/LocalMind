import {
  buscar,
  ejecutarBusqueda,
  formatForModel,
  parseBrave,
  parseDuckDuckGo,
  SEARCH_API_SECRET,
} from '../src/lib/WebSearchService';
import {saveSecret} from '../src/lib/secrets';
import {saveSearchApi} from '../src/lib/storage';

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

type Host = 'brave' | 'ddg' | 'braveApi' | 'tavily';

function hostKey(url: string): Host {
  if (url.includes('api.search.brave.com')) {
    return 'braveApi';
  }
  if (url.includes('tavily.com')) {
    return 'tavily';
  }
  return url.includes('brave.com') ? 'brave' : 'ddg';
}

/** fetch que contesta según el host. */
function mockFetch(replies: Partial<Record<Host, Reply>>) {
  const fn = jest.fn(async (url: string, _init?: any) => {
    const reply = replies[hostKey(url)];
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
  saveSearchApi(null);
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
      brave: {status: 200, body: '<html><title>Captcha</title>verifica</html>'},
      ddg: {status: 200, body: ddgPage(['T', 'R'])},
    });
    const trace: string[] = [];
    expect(await buscar('x', null, trace)).toMatchObject({kind: 'results', via: 'duckduckgo'});
    expect(trace).toEqual([
      'brave falló: el buscador no devolvió una página de resultados (HTTP 200, 43 car., título "Captcha")',
      'duckduckgo 1 resultados',
    ]);
  });

  it('la página anti-bots de DuckDuckGo es un fallo, no "sin resultados"', async () => {
    mockFetch({
      brave: {status: 200, body: '<html>captcha</html>'},
      ddg: {status: 202, body: '<div class="anomaly-modal__mask"></div>'},
    });
    expect(await buscar('x')).toMatchObject({kind: 'failed'});
  });

  it('si todo falla dice el motivo de la fuente preferida', async () => {
    mockFetch({
      brave: {status: 429, body: ''},
      ddg: {status: 202, body: '<div class="anomaly-modal__mask"></div>'},
    });
    expect(await buscar('x')).toEqual({
      kind: 'failed',
      query: 'x',
      reason: 'el buscador limitó las consultas',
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

describe('APIs con clave', () => {
  const braveJson = JSON.stringify({
    web: {
      results: [
        {
          title: 'Dólar hoy',
          description: 'Cerró en <strong>$947</strong>',
          age: '2 hours ago',
          url: 'https://www.bolsadechile.cl/dolar',
          profile: {name: 'BolsaDeChile'},
        },
      ],
    },
  });

  it('la API de Brave va primero y manda la clave en su cabecera', async () => {
    const fetchMock = mockFetch({braveApi: {status: 200, body: braveJson}});
    const out = await buscar('dólar', {api: 'brave', key: 'K'});
    expect(out).toEqual({
      kind: 'results',
      query: 'dólar',
      via: 'brave-api',
      items: [{title: 'Dólar hoy', source: 'BolsaDeChile', snippet: '2 hours ago - Cerró en $947'}],
    });
    expect(fetchMock.mock.calls[0][1].headers['X-Subscription-Token']).toBe('K');
  });

  it('Tavily por POST con la clave de portador', async () => {
    const fetchMock = mockFetch({
      tavily: {
        status: 200,
        body: JSON.stringify({
          results: [{title: 'T', content: 'C', url: 'https://www.emol.com/x'}],
        }),
      },
    });
    const out = await buscar('q', {api: 'tavily', key: 'K'});
    expect(out).toMatchObject({via: 'tavily', items: [{title: 'T', source: 'emol.com', snippet: 'C'}]});
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer K');
    expect(JSON.parse(init.body)).toMatchObject({query: 'q', max_results: 3});
  });

  it('si la API falla se sigue sin clave', async () => {
    mockFetch({
      braveApi: {status: 429, body: ''},
      brave: {status: 200, body: bravePage(braveResult('T', 'S', 'R'))},
    });
    expect(await buscar('q', {api: 'brave', key: 'K'})).toMatchObject({via: 'brave'});
  });

  it('con todo caído, el motivo es el de la API: una clave mala se ve', async () => {
    mockFetch({
      braveApi: {status: 401, body: ''},
      brave: {status: 429, body: ''},
      ddg: {status: 202, body: ''},
    });
    expect(await buscar('q', {api: 'brave', key: 'K'})).toMatchObject({
      kind: 'failed',
      reason: 'la clave de Brave no es válida',
    });
  });

  it('ejecutarBusqueda usa la API y la clave guardadas en ajustes', async () => {
    await saveSecret(SEARCH_API_SECRET.tavily, 'guardada');
    saveSearchApi('tavily');
    const fetchMock = mockFetch({
      tavily: {status: 200, body: JSON.stringify({results: [{title: 'T', content: 'C'}]})},
    });
    await ejecutarBusqueda('q');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer guardada');
  });

  it('con la API elegida pero sin clave, busca sin clave', async () => {
    saveSearchApi('brave');
    const fetchMock = mockFetch({
      brave: {status: 200, body: bravePage(braveResult('T', 'S', 'R'))},
    });
    await ejecutarBusqueda('q');
    expect(fetchMock.mock.calls[0][0]).toContain('search.brave.com/search');
  });
});

describe('ejecutarBusqueda', () => {
  it('deja una línea en logcat con lo que recibe el modelo, sin la clave', async () => {
    await saveSecret(SEARCH_API_SECRET.brave, 'secreta');
    saveSearchApi('brave');
    mockFetch({braveApi: {status: 401, body: ''}, brave: {status: 200, body: bravePage(braveResult('T', 'S', 'R'))}});
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    await ejecutarBusqueda('dólar');
    expect(info).toHaveBeenCalledTimes(1);
    const line = info.mock.calls[0][0] as string;
    expect(line).toContain('[busqueda] results via=brave n=1 api=brave q="dólar"');
    expect(line).toContain('al modelo: Resultados de la búsqueda');
    expect(line).toContain('fuentes: brave-api falló: la clave de Brave no es válida · brave 1 resultados');
    expect(line).not.toContain('\n');
    expect(line).not.toContain('secreta');
    info.mockRestore();
  });

  it('nunca lanza', async () => {
    (global as any).fetch = () => {
      throw new Error('boom');
    };
    await expect(ejecutarBusqueda('x')).resolves.toContain('falló');
  });
});

describe('formatForModel', () => {
  it('resultados numerados, en texto normal y sin etiqueta', () => {
    const msg = formatForModel({
      kind: 'results',
      query: 'dólar hoy',
      via: 'brave',
      items: [
        {title: 'Dólar hoy', source: 'BolsaDeChile', snippet: 'hace 1 hora - $947'},
        {title: 'Otro', snippet: 'texto'},
      ],
    });
    expect(msg).toBe(
      'Resultados de la búsqueda "dólar hoy". Responde con ellos, sin volver a buscar:\n' +
        '1. Dólar hoy (BolsaDeChile): hace 1 hora - $947\n' +
        '2. Otro: texto',
    );
    expect(msg).not.toContain('[');
  });

  it('sin resultados y fallo le dicen que no vuelva a buscar', () => {
    const empty = formatForModel({kind: 'empty', query: 'q'});
    const failed = formatForModel({kind: 'failed', query: 'q', reason: 'el buscador bloqueó la consulta'});
    expect(empty).toBe(
      'La búsqueda "q" no encontró resultados. Díselo al usuario en una frase y ofrécele lo que sabes del tema. No vuelvas a buscar.',
    );
    expect(failed).toContain('falló: el buscador bloqueó la consulta.');
    expect(failed).toContain('No vuelvas a buscar.');
  });
});
