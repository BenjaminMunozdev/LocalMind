/**
 * Cliente compatible con OpenAI y motor remoto.
 *
 * El transporte es falso y hace de servidor: los tests guionizan cabeceras y
 * trozos de cuerpo, cortados donde convenga, y miran qué sale por onDelta y
 * qué devuelve o lanza la completion.
 *
 * @format
 */

import type {ChatDelta, ChatRequest} from '../src/lib/chat/types';
import {createRemoteEngine} from '../src/lib/engines/remote';
import {
  buildChatBody,
  listModels,
  normalizeBaseUrl,
  parseModelList,
  REMOTE_MAX_TOKENS,
  streamChat,
  type ProviderConfig,
} from '../src/lib/openai/client';
import {ProviderError} from '../src/lib/openai/errors';
import {NetworkError, type HttpHandlers, type HttpRequest, type Transport} from '../src/lib/openai/transport';

/* ─── Servidor falso ─── */

interface FakeCall {
  request: HttpRequest;
  handlers: HttpHandlers;
  aborted: boolean;
  head(status: number, headers?: Record<string, string>): void;
  send(text: string): void;
  finish(): void;
  failNetwork(): void;
}

function fakeServer() {
  const calls: FakeCall[] = [];
  const transport: Transport = (request, handlers) => {
    let resolve!: (v: 'complete' | 'aborted') => void;
    let reject!: (e: unknown) => void;
    const done = new Promise<'complete' | 'aborted'>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    let settled = false;
    const call: FakeCall = {
      request,
      handlers,
      aborted: false,
      head: (status, headers = {}) =>
        handlers.onHead(status, name => headers[name.toLowerCase()] ?? null),
      send: text => handlers.onText(text),
      finish: () => {
        settled = true;
        resolve('complete');
      },
      failNetwork: () => {
        settled = true;
        reject(new NetworkError());
      },
    };
    calls.push(call);
    return {
      done,
      abort: () => {
        if (!settled) {
          settled = true;
          call.aborted = true;
          resolve('aborted');
        }
      },
    };
  };
  return {calls, transport};
}

const SECRET = 'sk-or-v1-abcdef0123456789';

const config: ProviderConfig = {
  name: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1/',
  apiKey: SECRET,
};

const request: ChatRequest = {
  messages: [
    {role: 'system', content: 'sé breve'},
    {role: 'user', content: 'hola'},
  ],
  temperature: 0.7,
};

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
const delta = (d: Record<string, unknown>, finish: string | null = null) =>
  sse({choices: [{index: 0, delta: d, finish_reason: finish}]});

/**
 * Streams abiertos por cada test. Los que el test no cierra dejarían armado el
 * temporizador de inactividad (60 s), que al vencer rechaza fuera del test y
 * tumba al worker de Jest.
 */
const openStreams: ReturnType<typeof streamChat>[] = [];

afterEach(async () => {
  const pending = openStreams.splice(0);
  pending.forEach(st => st.abort());
  await Promise.all(pending.map(st => st.result.catch(() => {})));
});

function start(
  server = fakeServer(),
  opts: {now?: () => number; idleTimeoutMs?: number; config?: ProviderConfig} = {},
) {
  const deltas: ChatDelta[] = [];
  const stream = streamChat(
    opts.config ?? config,
    'anthropic/claude-sonnet-4.5',
    request,
    d => deltas.push(d),
    {transport: server.transport, now: opts.now, idleTimeoutMs: opts.idleTimeoutMs},
  );
  openStreams.push(stream);
  return {stream, deltas, server, call: server.calls[0]};
}

const contentOf = (deltas: ChatDelta[]) => deltas.map(d => d.content ?? '').join('');

/* ─── Petición ─── */

describe('petición', () => {
  it('va a /chat/completions con la clave y sin barras dobles', () => {
    const {call} = start();
    expect(call.request.method).toBe('POST');
    expect(call.request.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(call.request.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(call.request.headers.Accept).toBe('text/event-stream');
    expect(call.request.headers['Content-Type']).toBe('application/json');
  });

  it('sin clave no manda Authorization: un Ollama propio no la pide', () => {
    const {call} = start(fakeServer(), {
      config: {name: 'ollama', baseUrl: 'https://pc.tail1234.ts.net/v1', apiKey: null},
    });
    expect('Authorization' in call.request.headers).toBe(false);
  });

  it('solo manda lo estándar', () => {
    const {call} = start();
    const body = JSON.parse(call.request.body!);
    expect(body).toEqual({
      model: 'anthropic/claude-sonnet-4.5',
      messages: request.messages,
      stream: true,
      stream_options: {include_usage: true},
      temperature: 0.7,
      max_tokens: REMOTE_MAX_TOKENS,
    });
  });

  it('manda siempre un max_tokens que no corta respuestas normales', () => {
    // Sin él, OpenRouter reserva saldo contra el máximo del modelo (131072)
    // y responde 402 aunque la respuesta sea corta.
    const {call} = start();
    expect(JSON.parse(call.request.body!).max_tokens).toBe(8192);
    expect(REMOTE_MAX_TOKENS).toBe(8192);
    // También sin stream_options y con herramientas: va en toda petición.
    expect(buildChatBody('m', request, false).max_tokens).toBe(8192);
    expect(
      buildChatBody('m', {...request, tools: [{type: 'function', function: {name: 'f'}}]}, true)
        .max_tokens,
    ).toBe(8192);
  });

  it('las herramientas viajan tal cual cuando se piden', () => {
    const tools = [{type: 'function' as const, function: {name: 'hora'}}];
    const body = buildChatBody(
      'm',
      {...request, tools, tool_choice: 'auto', parallel_tool_calls: false},
      true,
    );
    expect(body.tools).toEqual(tools);
    expect(body.tool_choice).toBe('auto');
    expect(body.parallel_tool_calls).toBe(false);
  });

  it('reenvía `extra` en el mensaje y omite una lista de llamadas vacía', () => {
    const body = buildChatBody(
      'm',
      {
        ...request,
        messages: [
          {role: 'assistant', content: 'a', tool_calls: [], extra: {reasoning_details: [1]}},
          {
            role: 'assistant',
            content: null,
            tool_calls: [{id: 'c', type: 'function', function: {name: 'f', arguments: '{}'}}],
          },
          {role: 'tool', content: 'ok', tool_call_id: 'c'},
        ],
      },
      false,
    );
    expect(body.messages).toEqual([
      {role: 'assistant', content: 'a', reasoning_details: [1]},
      {
        role: 'assistant',
        content: null,
        tool_calls: [{id: 'c', type: 'function', function: {name: 'f', arguments: '{}'}}],
      },
      {role: 'tool', content: 'ok', tool_call_id: 'c'},
    ]);
    expect('stream_options' in body).toBe(false);
  });

  it('solo HTTPS: una URL en claro no llega a salir', async () => {
    const server = fakeServer();
    const {stream} = start(server, {
      config: {name: 'ollama', baseUrl: 'http://192.168.1.10:11434/v1', apiKey: null},
    });
    await expect(stream.result).rejects.toMatchObject({kind: 'config'});
    expect(server.calls).toHaveLength(0);
  });

  it('normaliza la URL base', () => {
    expect(normalizeBaseUrl('  https://api.groq.com/openai/v1///  ')).toBe(
      'https://api.groq.com/openai/v1',
    );
    expect(() => normalizeBaseUrl('https://')).toThrow(ProviderError);
    expect(() => normalizeBaseUrl('ftp://x')).toThrow(/https/);
  });
});

/* ─── Stream ─── */

describe('stream', () => {
  it('entrega el contenido como delta aunque el cuerpo llegue troceado', async () => {
    const {stream, deltas, call} = start();
    const body =
      ': OPENROUTER PROCESSING\n\n' +
      delta({role: 'assistant', content: ''}) +
      delta({content: 'Ho'}) +
      delta({content: 'la.'}, 'stop') +
      'data: [DONE]\n\n';
    call.head(200, {'content-type': 'text/event-stream'});
    // Cortes a mitad de línea y a mitad de JSON.
    for (let i = 0; i < body.length; i += 7) {
      call.send(body.slice(i, i + 7));
    }
    call.finish();
    const result = await stream.result;
    expect(deltas).toEqual([{content: 'Ho'}, {content: 'la.'}]);
    expect(result.content).toBe('Hola.');
    expect(result.stopReason).toBe('eos');
    expect(result.interrupted).toBe(false);
  });

  it('acumula el razonamiento, llegue como reasoning_content o como reasoning', async () => {
    const {stream, deltas, call} = start();
    call.head(200);
    call.send(delta({reasoning_content: 'uno '}));
    call.send(delta({reasoning: 'dos'}));
    // Los dos campos con el mismo texto no se suman.
    call.send(delta({reasoning: ' tres', reasoning_content: ' tres'}));
    call.send(delta({content: 'Listo'}, 'stop'));
    call.finish();
    const result = await stream.result;
    expect(deltas.filter(d => d.reasoningSoFar).map(d => d.reasoningSoFar)).toEqual([
      'uno ',
      'uno dos',
      'uno dos tres',
    ]);
    expect(result.reasoning).toBe('uno dos tres');
    expect(result.content).toBe('Listo');
  });

  it('separa un <think> inicial del contenido', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(delta({content: '<thi'}));
    call.send(delta({content: 'nk>pienso</th'}));
    call.send(delta({content: 'ink>\nRespuesta'}, 'stop'));
    call.finish();
    const result = await stream.result;
    expect(result.reasoning).toBe('pienso');
    expect(result.content).toBe('Respuesta');
  });

  it('reconstruye llamadas a herramientas repartidas en varios chunks', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(
      delta({
        tool_calls: [
          {index: 0, id: 'call_a', type: 'function', function: {name: 'hora', arguments: ''}},
        ],
      }),
    );
    call.send(delta({tool_calls: [{index: 0, function: {arguments: '{"zona":'}}]}));
    // Algún servidor repite el nombre: no se duplica.
    call.send(delta({tool_calls: [{index: 0, function: {name: 'hora', arguments: '"UTC"}'}}]}));
    call.send(
      delta({
        tool_calls: [{index: 1, id: 'call_b', function: {name: 'clima', arguments: '{}'}}],
      }),
    );
    call.send(delta({}, 'tool_calls'));
    call.send('data: [DONE]\n\n');
    call.finish();
    const result = await stream.result;
    expect(result.toolCalls).toEqual([
      {id: 'call_a', type: 'function', function: {name: 'hora', arguments: '{"zona":"UTC"}'}},
      {id: 'call_b', type: 'function', function: {name: 'clima', arguments: '{}'}},
    ]);
    expect(result.stopReason).toBe('toolCalls');
    expect(result.content).toBe('');
  });

  it('usa la cuenta de tokens del proveedor y mide tiempos en el cliente', async () => {
    let t = 1000;
    const {stream, call} = start(fakeServer(), {now: () => t});
    call.head(200);
    t = 1400; // 400 ms hasta el primer delta
    call.send(delta({content: 'a'}));
    t = 2400; // 1 s generando
    call.send(delta({content: 'b'}, 'stop'));
    // include_usage: el uso llega en un último chunk con choices vacío.
    call.send(sse({choices: [], usage: {prompt_tokens: 30, completion_tokens: 20}}));
    call.send('data: [DONE]\n\n');
    call.finish();
    const result = await stream.result;
    expect(result.usage).toEqual({promptTokens: 30, completionTokens: 20});
    expect(result.contextTokens).toBe(50);
    expect(result.timing).toEqual({
      tokensPerSecond: 20,
      msPerToken: 50,
      promptMs: 400,
      tokensPredicted: 20,
    });
  });

  it('sin cuenta del proveedor no inventa tokens', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(delta({content: 'a'}, 'stop'));
    call.finish();
    const result = await stream.result;
    expect(result.usage).toBeUndefined();
    expect(result.timing.tokensPredicted).toBe(0);
    expect(result.timing.tokensPerSecond).toBe(0);
    expect(result.contextTokens).toBe(0);
  });

  it.each([
    ['length', 'limit'],
    ['content_filter', 'filtered'],
    ['stop', 'eos'],
  ])('finish_reason %s se lee como %s', async (finish, reason) => {
    const {stream, call} = start();
    call.head(200);
    call.send(delta({content: 'x'}, finish));
    call.finish();
    await expect(stream.result).resolves.toMatchObject({stopReason: reason});
  });

  it('abortar resuelve con lo recibido y marcado como interrumpido', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(delta({content: 'a medias'}));
    stream.abort();
    const result = await stream.result;
    expect(call.aborted).toBe(true);
    expect(result.interrupted).toBe(true);
    expect(result.content).toBe('a medias');
  });

  it('un servidor que ignora stream:true y responde JSON entero también vale', async () => {
    const {stream, deltas, call} = start();
    call.head(200, {'content-type': 'application/json; charset=utf-8'});
    call.send(
      JSON.stringify({
        choices: [{message: {role: 'assistant', content: 'Entera'}, finish_reason: 'stop'}],
        usage: {prompt_tokens: 3, completion_tokens: 1},
      }),
    );
    call.finish();
    const result = await stream.result;
    expect(deltas).toEqual([{content: 'Entera'}]);
    expect(result.content).toBe('Entera');
    expect(result.usage).toEqual({promptTokens: 3, completionTokens: 1});
  });
});

/* ─── Errores ─── */

describe('errores HTTP', () => {
  async function failWith(status: number, body: string, headers: Record<string, string> = {}) {
    const {stream, call} = start();
    call.head(status, headers);
    call.send(body);
    call.finish();
    try {
      await stream.result;
    } catch (err) {
      return err as ProviderError;
    }
    throw new Error('no falló');
  }

  it('401: clave rechazada, sin la clave en el mensaje aunque el cuerpo la repita', async () => {
    const err = await failWith(
      401,
      JSON.stringify({error: {message: `Invalid key ${SECRET}`, code: 401}}),
    );
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe('auth');
    expect(err.message).toContain('openrouter rechazó la clave (401)');
    expect(err.message).not.toContain(SECRET);
    expect(err.message).toContain('[clave]');
  });

  it('402: sin saldo', async () => {
    expect((await failWith(402, '{"error":{"message":"Insufficient credits"}}')).kind).toBe(
      'credits',
    );
  });

  it('404: modelo o URL base', async () => {
    const err = await failWith(404, 'Not Found');
    expect(err.kind).toBe('notFound');
    expect(err.message).toContain('anthropic/claude-sonnet-4.5');
  });

  it('429: con los segundos de Retry-After', async () => {
    const err = await failWith(429, '{"error":{"message":"slow down"}}', {'retry-after': '12'});
    expect(err.kind).toBe('rateLimit');
    expect(err.retryAfterSec).toBe(12);
    expect(err.message).toContain('reintenta en 12 s');
  });

  it('5xx: fallo del proveedor', async () => {
    expect((await failWith(503, 'upstream down')).kind).toBe('server');
  });

  it('otro 400: se enseña el detalle, recortado', async () => {
    const err = await failWith(400, JSON.stringify({error: {message: 'x'.repeat(500)}}));
    expect(err.kind).toBe('badRequest');
    expect(err.message.length).toBeLessThan(300);
  });

  describe('ventana excedida', () => {
    it.each([
      [
        'OpenAI, por código',
        {
          error: {
            message:
              "This model's maximum context length is 8192 tokens. However, your messages resulted in 9013 tokens. Please reduce the length of the messages.",
            type: 'invalid_request_error',
            code: 'context_length_exceeded',
          },
        },
        {max: 8192, requested: 9013},
      ],
      [
        'OpenRouter',
        {
          error: {
            message:
              "This endpoint's maximum context length is 131072 tokens. However, you requested about 140211 tokens (140211 of text input). Please reduce the length of either one, or use the \"middle-out\" transform to compress your prompt automatically.",
            code: 400,
          },
        },
        {max: 131072, requested: 140211},
      ],
      [
        'Anthropic a través de OpenRouter',
        {error: {message: 'prompt is too long: 210000 tokens > 200000 maximum', code: 400}},
        {max: 200000, requested: 210000},
      ],
      [
        'Gemini',
        [
          {
            error: {
              code: 400,
              message:
                'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).',
              status: 'INVALID_ARGUMENT',
            },
          },
        ],
        {max: 1048576, requested: 1200000},
      ],
      [
        'Groq, sin cifras',
        {
          error: {
            message: 'Please reduce the length of the messages or completion.',
            type: 'invalid_request_error',
            code: 'context_length_exceeded',
          },
        },
        {},
      ],
    ])('%s', async (_name, body, limit) => {
      const err = await failWith(400, JSON.stringify(body));
      expect(err.kind).toBe('contextLength');
      expect(err.contextLimit).toEqual(limit);
      expect(err.message).toContain('no cabe en la ventana de anthropic/claude-sonnet-4.5');
    });

    it('con cifras, el mensaje las dice', async () => {
      const err = await failWith(
        400,
        '{"error":{"message":"prompt is too long: 210000 tokens > 200000 maximum"}}',
      );
      expect(err.message).toContain('pide 210000 tokens de 200000');
    });

    it('un 400 cualquiera no es ventana excedida', async () => {
      const err = await failWith(400, '{"error":{"message":"temperature must be <= 2"}}');
      expect(err.kind).toBe('badRequest');
    });
  });
});

describe('errores del stream', () => {
  it('un objeto error a mitad de stream corta con lo ya entregado', async () => {
    const {stream, deltas, call} = start();
    call.head(200);
    call.send(delta({content: 'Empie'}));
    call.send(sse({error: {message: 'Upstream provider error', code: 502}}));
    await expect(stream.result).rejects.toMatchObject({kind: 'stream'});
    expect(call.aborted).toBe(true);
    expect(contentOf(deltas)).toBe('Empie');
  });

  it('una ventana excedida a mitad de stream se reconoce igual', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(sse({error: {message: 'prompt is too long: 9 tokens > 8 maximum'}}));
    await expect(stream.result).rejects.toMatchObject({
      kind: 'contextLength',
      contextLimit: {requested: 9, max: 8},
    });
  });

  it('un cuerpo que termina sin [DONE] ni finish_reason es un corte', async () => {
    const {stream, deltas, call} = start();
    call.head(200);
    call.send(delta({content: 'a medias'}));
    call.finish();
    await expect(stream.result).rejects.toMatchObject({kind: 'stream'});
    expect(contentOf(deltas)).toBe('a medias');
  });

  it('con finish_reason, la falta de [DONE] no importa', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send(delta({content: 'ok'}, 'stop'));
    call.finish();
    await expect(stream.result).resolves.toMatchObject({content: 'ok'});
  });

  it('un fragmento que no es JSON es un error de protocolo', async () => {
    const {stream, call} = start();
    call.head(200);
    call.send('data: {roto\n\n');
    await expect(stream.result).rejects.toMatchObject({kind: 'protocol'});
  });

  it('un fallo de red se dice sin detalle', async () => {
    const {stream, call} = start();
    call.failNetwork();
    await expect(stream.result).rejects.toMatchObject({
      kind: 'network',
      message: 'sin conexión con openrouter',
    });
  });

  describe('inactividad', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('sin datos durante el plazo, corta', async () => {
      const {stream, call} = start(fakeServer(), {idleTimeoutMs: 1000});
      call.head(200);
      jest.advanceTimersByTime(1001);
      await expect(stream.result).rejects.toMatchObject({kind: 'timeout'});
      expect(call.aborted).toBe(true);
    });

    it('los latidos reinician el plazo: no es un tope total', async () => {
      const {stream, call} = start(fakeServer(), {idleTimeoutMs: 1000});
      call.head(200);
      for (let i = 0; i < 5; i++) {
        jest.advanceTimersByTime(900);
        call.send(': OPENROUTER PROCESSING\n\n');
      }
      call.send(delta({content: 'tarde pero llega'}, 'stop'));
      call.finish();
      await expect(stream.result).resolves.toMatchObject({content: 'tarde pero llega'});
      expect(call.aborted).toBe(false);
    });
  });
});

/* ─── Modelos ─── */

describe('modelos', () => {
  it('normaliza la lista y las distintas formas de decir la ventana', () => {
    expect(
      parseModelList({
        object: 'list',
        data: [
          {id: 'anthropic/claude-sonnet-4.5', name: 'Anthropic: Claude Sonnet 4.5', context_length: 1000000},
          {id: 'llama-3.3-70b-versatile', context_window: 131072},
          {id: 'mistral-large-latest', max_context_length: 131072},
          {id: 'x/y', top_provider: {context_length: 8192}},
          {id: 'qwen3:8b', name: 'qwen3:8b'},
          {id: 'qwen3:8b'},
          {nope: true},
        ],
      }),
    ).toEqual([
      {id: 'anthropic/claude-sonnet-4.5', name: 'Anthropic: Claude Sonnet 4.5', contextLength: 1000000},
      {id: 'llama-3.3-70b-versatile', contextLength: 131072},
      {id: 'mistral-large-latest', contextLength: 131072},
      {id: 'x/y', contextLength: 8192},
      {id: 'qwen3:8b'},
    ]);
    expect(parseModelList([{id: 'a'}])).toEqual([{id: 'a'}]);
    expect(parseModelList({nada: 1})).toEqual([]);
  });

  it('pide /models con la clave, si la hay', async () => {
    const server = fakeServer();
    const pending = listModels(config, {transport: server.transport});
    const call = server.calls[0];
    expect(call.request).toMatchObject({
      method: 'GET',
      url: 'https://openrouter.ai/api/v1/models',
      headers: {Authorization: `Bearer ${SECRET}`, Accept: 'application/json'},
    });
    call.head(200);
    call.send('{"data":[{"id":"a"},');
    call.send('{"id":"b"}]}');
    call.finish();
    await expect(pending).resolves.toEqual([{id: 'a'}, {id: 'b'}]);
  });

  it('un proveedor sin /models responde 404 y se dice como tal', async () => {
    const server = fakeServer();
    const pending = listModels(config, {transport: server.transport});
    server.calls[0].head(404);
    server.calls[0].finish();
    await expect(pending).rejects.toMatchObject({kind: 'notFound'});
  });
});

/* ─── Motor remoto ─── */

describe('motor remoto', () => {
  function engineWith(server = fakeServer()) {
    const resolveConfig = jest.fn(async () => config);
    const engine = createRemoteEngine({
      providerId: 'p1',
      model: 'anthropic/claude-sonnet-4.5',
      resolveConfig,
      clientOptions: {transport: server.transport},
    });
    return {engine, resolveConfig, server};
  }

  /** Deja correr las promesas pendientes, lectura de la clave incluida. */
  const flush = () => new Promise(resolve => setImmediate(resolve));

  it('cumple el contrato y lee la configuración en cada completion', async () => {
    const {engine, resolveConfig, server} = engineWith();
    expect(engine.kind).toBe('remote');
    for (let i = 0; i < 2; i++) {
      const turn = engine.complete(request, () => {});
      await flush();
      const call = server.calls[i];
      call.head(200);
      call.send(delta({content: `r${i}`}, 'stop'));
      call.finish();
      await expect(turn).resolves.toMatchObject({content: `r${i}`});
    }
    expect(resolveConfig).toHaveBeenCalledTimes(2);
  });

  it('stop corta el stream y la completion resuelve interrumpida', async () => {
    const {engine, server} = engineWith();
    const turn = engine.complete(request, () => {});
    await flush();
    server.calls[0].head(200);
    server.calls[0].send(delta({content: 'parte'}));
    await engine.stop();
    await expect(turn).resolves.toMatchObject({interrupted: true, content: 'parte'});
  });

  it('stop mientras se lee la clave no llega a abrir la conexión', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const server = fakeServer();
    const engine = createRemoteEngine({
      providerId: 'p1',
      model: 'm',
      resolveConfig: async () => {
        await gate;
        return config;
      },
      clientOptions: {transport: server.transport},
    });
    const turn = engine.complete(request, () => {});
    await engine.stop();
    release();
    await expect(turn).resolves.toMatchObject({interrupted: true, content: ''});
    expect(server.calls).toHaveLength(0);
  });

  it('whenIdle espera a la completion en vuelo, acabe bien o mal', async () => {
    const {engine, server} = engineWith();
    await expect(engine.whenIdle()).resolves.toBeUndefined();
    const turn = engine.complete(request, () => {});
    let idle = false;
    const waiting = engine.whenIdle().then(() => {
      idle = true;
    });
    await flush();
    expect(idle).toBe(false);
    server.calls[0].failNetwork();
    await expect(turn).rejects.toMatchObject({kind: 'network'});
    await waiting;
    expect(idle).toBe(true);
  });

  it('si el servidor rechaza stream_options, reintenta sin él y no lo vuelve a pedir', async () => {
    const {engine, server} = engineWith();
    const turn = engine.complete(request, () => {});
    await flush();
    server.calls[0].head(400);
    server.calls[0].send('{"error":{"message":"Unrecognized request argument: stream_options"}}');
    server.calls[0].finish();
    await flush();
    expect(server.calls).toHaveLength(2);
    expect(JSON.parse(server.calls[1].request.body!).stream_options).toBeUndefined();
    server.calls[1].head(200);
    server.calls[1].send(delta({content: 'ok'}, 'stop'));
    server.calls[1].finish();
    await expect(turn).resolves.toMatchObject({content: 'ok'});

    const next = engine.complete(request, () => {});
    await flush();
    expect(JSON.parse(server.calls[2].request.body!).stream_options).toBeUndefined();
    server.calls[2].head(200);
    server.calls[2].send(delta({content: 'ok'}, 'stop'));
    server.calls[2].finish();
    await next;
  });

  it('otro 400 no se reintenta', async () => {
    const {engine, server} = engineWith();
    const turn = engine.complete(request, () => {});
    await flush();
    server.calls[0].head(400);
    server.calls[0].send('{"error":{"message":"bad temperature"}}');
    server.calls[0].finish();
    await expect(turn).rejects.toMatchObject({kind: 'badRequest'});
    expect(server.calls).toHaveLength(1);
  });
});
