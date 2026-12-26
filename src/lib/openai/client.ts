/**
 * Cliente para cualquier API compatible con la de OpenAI.
 *
 * No hay nada específico de un proveedor: OpenRouter, Groq, Gemini, un Ollama
 * detrás de Tailscale o cualquier otro que hable este protocolo entran por la
 * misma puerta, cada uno con su URL base y, si la pide, su clave. Lo único
 * que se tolera son las variantes reales del protocolo —dos nombres para el
 * campo de razonamiento, dos para la ventana del modelo—, nunca ramas por
 * proveedor.
 *
 * Solo HTTPS: el tráfico en claro está cerrado a nivel de sistema y así se
 * queda. Un servidor en casa entra por un túnel con certificado.
 */

import type {
  ChatDelta,
  ChatMessage,
  ChatRequest,
  ChatResult,
  StopReason,
  ToolCall,
} from '../chat/types';
import {
  classifyHttpError,
  classifyStreamError,
  ProviderError,
  type ErrorContext,
} from './errors';
import {createSseParser} from './sse';
import {createThinkSplitter} from './think';
import {xhrTransport, type Transport} from './transport';
import {tr} from '../i18n';

/* ─── Configuración ─── */

export interface ProviderConfig {
  /** Nombre visible, para los mensajes de error. */
  name: string;
  baseUrl: string;
  /** null si el proveedor no pide clave, como un Ollama propio. */
  apiKey: string | null;
}

export interface ClientOptions {
  transport?: Transport;
  /**
   * Tiempo máximo sin recibir ni un byte. No es un tope total, que cortaría
   * respuestas largas: se reinicia con cada trozo, y los latidos de SSE
   * también cuentan.
   */
  idleTimeoutMs?: number;
  /** Reloj inyectable para medir tiempos en los tests. */
  now?: () => number;
}

export const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
/**
 * Tope de salida de cada petición remota.
 *
 * Sin él, OpenRouter reserva saldo contra el máximo de salida del modelo
 * (131072 en muchos) antes de generar, y responde 402 aunque la respuesta
 * vaya a ser corta. 8192 no corta respuestas normales —unas seis mil
 * palabras, o varios cientos de líneas de código— y la reserva baja en el
 * mismo factor. Si un proveedor para aquí, finish_reason es 'length' y la UI
 * lo dice como límite del proveedor. Ojo: en un modelo que razona, el
 * razonamiento también cuenta contra este tope.
 */
export const REMOTE_MAX_TOKENS = 8192;

/** Listar modelos es una petición corta: si tarda esto, algo va mal. */
const LIST_TIMEOUT_MS = 20_000;

/**
 * Normaliza y valida la URL base. Devuelve la URL sin barras finales, o lanza
 * un ProviderError de configuración con un mensaje que se puede enseñar.
 */
export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  // El esquema se mira antes de quitar barras: "https://" a secas perdería
  // las suyas y parecería no empezar por https://.
  if (!/^https:\/\//i.test(trimmed)) {
    throw new ProviderError(
      'config',
      tr('remoto.la_url_base_tiene_que'),
    );
  }
  const url = trimmed.replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(url)) {
    throw new ProviderError('config', tr('comun.la_url_base_no_es'));
  }
  return url;
}

function headersFor(config: ProviderConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {Accept: accept};
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }
  return headers;
}

/* ─── Petición ─── */

/**
 * El historial tal como lo espera el protocolo. Lo único que se transforma es
 * `extra`, que se reenvía en el nivel del mensaje sin interpretarlo, y una
 * lista de tool_calls vacía, que algunos proveedores rechazan.
 */
function toWire(message: ChatMessage): Record<string, unknown> {
  if (message.role === 'user' && message.images) {
    // Las imágenes son rutas del teléfono: no viajan al proveedor.
    const text = {...message};
    delete text.images;
    return text;
  }
  if (message.role !== 'assistant') {
    return message;
  }
  const {extra, tool_calls, ...rest} = message;
  return {
    ...extra,
    ...rest,
    ...(tool_calls && tool_calls.length > 0 ? {tool_calls} : {}),
  };
}

/**
 * Solo lo estándar. `top_k` y `min_p` no lo son, y `top_p` tampoco se manda:
 * algunos modelos de Claude rechazan `temperature` y `top_p` juntos.
 * `max_tokens` sí va siempre, a diferencia de en local: ver REMOTE_MAX_TOKENS.
 */
export function buildChatBody(
  model: string,
  request: ChatRequest,
  includeUsage: boolean,
): Record<string, unknown> {
  return {
    model,
    messages: request.messages.map(toWire),
    stream: true,
    ...(includeUsage ? {stream_options: {include_usage: true}} : {}),
    temperature: request.temperature,
    max_tokens: REMOTE_MAX_TOKENS,
    ...(request.tools ? {tools: request.tools} : {}),
    ...(request.tool_choice ? {tool_choice: request.tool_choice} : {}),
    ...(request.parallel_tool_calls !== undefined
      ? {parallel_tool_calls: request.parallel_tool_calls}
      : {}),
  };
}

/* ─── Respuesta ─── */

function toStopReason(finish: string | null): Exclude<StopReason, 'stopped'> {
  switch (finish) {
    case 'length':
      return 'limit';
    case 'tool_calls':
    case 'function_call':
      return 'toolCalls';
    case 'content_filter':
      return 'filtered';
    default:
      return 'eos';
  }
}

interface ToolSlot {
  id: string;
  name: string;
  args: string;
}

/**
 * Acumula un turno a partir de sus deltas, sean de un stream o de una
 * respuesta entera.
 */
function createAccumulator(onDelta: (delta: ChatDelta) => void, now: () => number) {
  const think = createThinkSplitter();
  let content = '';
  let reasoning = '';
  const tools: ToolSlot[] = [];
  let finish: string | null = null;
  let usage: {promptTokens: number; completionTokens: number} | undefined;
  let firstAt = 0;

  const mark = () => {
    if (firstAt === 0) {
      firstAt = now();
    }
  };

  const emit = (text: {content: string; reasoning: string}) => {
    if (text.reasoning) {
      mark();
      reasoning += text.reasoning;
      onDelta({reasoningSoFar: reasoning});
    }
    if (text.content) {
      mark();
      content += text.content;
      onDelta({content: text.content});
    }
  };

  return {
    /** Un `choices[0]` de un chunk de stream o de una respuesta entera. */
    choice(choice: Record<string, unknown>, part: Record<string, unknown>) {
      // Dos nombres en uso para el mismo campo. Se toma uno, no la suma: hay
      // proveedores que mandan los dos con el mismo texto.
      const r =
        typeof part.reasoning_content === 'string'
          ? part.reasoning_content
          : typeof part.reasoning === 'string'
          ? part.reasoning
          : '';
      if (r) {
        emit({content: '', reasoning: r});
      }
      if (typeof part.content === 'string' && part.content) {
        emit(think.push(part.content));
      }
      if (Array.isArray(part.tool_calls)) {
        mark();
        for (const raw of part.tool_calls as Array<Record<string, any>>) {
          const index = typeof raw.index === 'number' ? raw.index : tools.length;
          const slot = (tools[index] ??= {id: '', name: '', args: ''});
          if (typeof raw.id === 'string' && raw.id) {
            slot.id = raw.id;
          }
          const fn = raw.function ?? {};
          // El nombre llega entero en el primer delta. Algún servidor lo
          // repite en cada uno: se toma la primera vez y no se concatena.
          if (typeof fn.name === 'string' && fn.name && !slot.name) {
            slot.name = fn.name;
          }
          // Los argumentos sí llegan a trozos y se concatenan tal cual.
          if (typeof fn.arguments === 'string') {
            slot.args += fn.arguments;
          }
        }
      }
      if (typeof choice.finish_reason === 'string') {
        finish = choice.finish_reason;
      }
    },

    usage(raw: unknown) {
      if (typeof raw !== 'object' || raw === null) {
        return;
      }
      const u = raw as Record<string, unknown>;
      if (
        typeof u.prompt_tokens === 'number' &&
        typeof u.completion_tokens === 'number'
      ) {
        usage = {promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens};
      }
    },

    get finished() {
      return finish !== null;
    },

    close(startedAt: number, interrupted: boolean): ChatResult {
      emit(think.end());
      const endedAt = now();
      const toolCalls: ToolCall[] = tools
        .filter(Boolean)
        .map((slot, i) => ({
          id: slot.id || `call_${i}`,
          type: 'function',
          function: {name: slot.name, arguments: slot.args},
        }));
      const completion = usage?.completionTokens ?? 0;
      const genMs = firstAt > 0 ? endedAt - firstAt : 0;
      return {
        content,
        reasoning,
        toolCalls,
        interrupted,
        stopReason: toStopReason(finish),
        contextTokens: usage ? usage.promptTokens + usage.completionTokens : 0,
        usage,
        timing: {
          // Solo con la cuenta del proveedor: un chunk no es un token.
          tokensPerSecond: completion > 0 && genMs > 0 ? completion / (genMs / 1000) : 0,
          msPerToken: completion > 0 && genMs > 0 ? genMs / completion : 0,
          // Hasta el primer delta, red incluida: lo que el usuario espera.
          promptMs: firstAt > 0 ? firstAt - startedAt : 0,
          tokensPredicted: completion,
        },
      };
    },
  };
}

/* ─── Chat ─── */

export interface StreamCall {
  result: Promise<ChatResult>;
  /** Corta el stream. `result` resuelve con `interrupted: true`. */
  abort(): void;
}

/**
 * Una completion en streaming.
 *
 * Los deltas salen por `onDelta` con la misma semántica que el motor local:
 * contenido como delta, razonamiento acumulado. `result` rechaza con un
 * ProviderError; nunca con otra cosa.
 */
export function streamChat(
  config: ProviderConfig,
  model: string,
  request: ChatRequest,
  onDelta: (delta: ChatDelta) => void,
  options: ClientOptions & {includeUsage?: boolean} = {},
): StreamCall {
  const transport = options.transport ?? xhrTransport;
  const idleMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const ctx: ErrorContext = {provider: config.name, model, secret: config.apiKey};

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(config.baseUrl);
  } catch (err) {
    return {result: Promise.reject(err), abort: () => {}};
  }

  const startedAt = now();
  const acc = createAccumulator(onDelta, now);

  let status = 0;
  let retryAfter: string | null = null;
  /** Un servidor que ignora `stream: true` responde con JSON entero. */
  let wholeJson = false;
  let rawBody = '';
  let sawDone = false;
  /** Primer fallo del cuerpo; corta el transporte y se lanza al terminar. */
  let failure: ProviderError | null = null;
  let timedOut = false;
  let userAborted = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  let call: ReturnType<Transport> | null = null;
  const fail = (err: ProviderError) => {
    if (!failure) {
      failure = err;
      call?.abort();
    }
  };

  const parser = createSseParser(event => {
    if (failure || sawDone) {
      return;
    }
    if (event.data === '[DONE]') {
      sawDone = true;
      return;
    }
    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(event.data);
    } catch {
      fail(new ProviderError('protocol', tr('remoto.mando_un_fragmento_ilegible', {nombre: config.name})));
      return;
    }
    if (chunk.error !== undefined && chunk.error !== null) {
      fail(classifyStreamError(chunk, ctx));
      return;
    }
    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const choice = choices[0] as Record<string, unknown> | undefined;
    if (choice && typeof choice.delta === 'object' && choice.delta !== null) {
      acc.choice(choice, choice.delta as Record<string, unknown>);
    } else if (choice) {
      acc.choice(choice, {});
    }
    // Con include_usage el uso llega en un último chunk con `choices` vacío;
    // otros lo mandan junto al finish_reason.
    acc.usage(chunk.usage);
  });

  const armIdle = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => {
      timedOut = true;
      call?.abort();
    }, idleMs);
  };

  armIdle();
  call = transport(
    {
      method: 'POST',
      url: `${baseUrl}/chat/completions`,
      headers: {
        ...headersFor(config, 'text/event-stream'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildChatBody(model, request, options.includeUsage ?? true)),
    },
    {
      onHead(code, header) {
        armIdle();
        status = code;
        retryAfter = header('retry-after');
        const type = (header('content-type') ?? '').toLowerCase();
        wholeJson = code >= 200 && code < 300 && type.includes('application/json');
      },
      onText(text) {
        armIdle();
        if (status < 200 || status >= 300 || wholeJson) {
          rawBody += text;
          return;
        }
        parser.push(text);
      },
    },
  );

  const result = (async (): Promise<ChatResult> => {
    let outcome: 'complete' | 'aborted';
    try {
      outcome = await call.done;
    } catch {
      // El transporte solo rechaza por red, y sin detalle a propósito.
      throw new ProviderError('network', tr('remoto.sin_conexion_con', {nombre: config.name}));
    } finally {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
    }

    if (failure) {
      throw failure;
    }
    if (timedOut) {
      throw new ProviderError(
        'timeout',
        tr('remoto.dejo_de_responder_s_sin', {nombre: config.name, s: Math.round(idleMs / 1000)}),
      );
    }
    if (status !== 0 && (status < 200 || status >= 300)) {
      if (userAborted && outcome === 'aborted') {
        return acc.close(startedAt, true);
      }
      throw classifyHttpError(status, rawBody, retryAfter, ctx);
    }
    if (outcome === 'aborted') {
      return acc.close(startedAt, true);
    }

    if (wholeJson) {
      parseWholeResponse(rawBody, acc, config.name);
      return acc.close(startedAt, false);
    }

    parser.end();
    if (failure) {
      throw failure;
    }
    if (!sawDone && !acc.finished) {
      // El cuerpo terminó sin [DONE] ni finish_reason: la conexión se cerró a
      // mitad. Lo recibido ya se entregó; el turno decide qué hacer con ello.
      throw new ProviderError(
        'stream',
        tr('remoto.cerro_la_conexion_antes_de', {nombre: config.name}),
      );
    }
    return acc.close(startedAt, false);
  })();

  return {
    result,
    abort: () => {
      userAborted = true;
      call?.abort();
    },
  };
}

/** Respuesta sin streaming: el mismo acumulador, en un solo paso. */
function parseWholeResponse(
  raw: string,
  acc: ReturnType<typeof createAccumulator>,
  provider: string,
): void {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ProviderError('protocol', tr('remoto.mando_una_respuesta_ilegible', {proveedor: provider}));
  }
  const choice = (Array.isArray(json.choices) ? json.choices[0] : undefined) as
    | Record<string, unknown>
    | undefined;
  if (!choice || typeof choice.message !== 'object' || choice.message === null) {
    throw new ProviderError('protocol', tr('remoto.mando_una_respuesta_sin_contenido', {proveedor: provider}));
  }
  acc.choice(choice, choice.message as Record<string, unknown>);
  acc.usage(json.usage);
}

/* ─── Modelos ─── */

export interface RemoteModelInfo {
  id: string;
  /** Nombre legible, si el proveedor lo da (OpenRouter sí). */
  name?: string;
  /** Ventana en tokens, si el proveedor la da. */
  contextLength?: number;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/**
 * Normaliza la lista de `/models`. Cada proveedor llama distinto a la
 * ventana: `context_length` (OpenRouter), `context_window` (Groq),
 * `max_context_length` (Mistral), o dentro de `top_provider`.
 */
export function parseModelList(raw: unknown): RemoteModelInfo[] {
  const root = raw as Record<string, unknown> | unknown[] | null;
  const list = Array.isArray(root)
    ? root
    : root && Array.isArray((root as Record<string, unknown>).data)
    ? ((root as Record<string, unknown>).data as unknown[])
    : null;
  if (!list) {
    return [];
  }
  const seen = new Set<string>();
  const out: RemoteModelInfo[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const m = item as Record<string, any>;
    if (typeof m.id !== 'string' || !m.id || seen.has(m.id)) {
      continue;
    }
    seen.add(m.id);
    const contextLength =
      positive(m.context_length) ??
      positive(m.context_window) ??
      positive(m.max_context_length) ??
      positive(m.top_provider?.context_length);
    out.push({
      id: m.id,
      ...(typeof m.name === 'string' && m.name && m.name !== m.id ? {name: m.name} : {}),
      ...(contextLength ? {contextLength} : {}),
    });
  }
  return out;
}

/**
 * Pide la lista de modelos. Un proveedor que no expone `/models` responde con
 * un 404: eso no es un fallo del proveedor, y quien llama deja escribir el id
 * a mano.
 */
export async function listModels(
  config: ProviderConfig,
  options: ClientOptions = {},
): Promise<RemoteModelInfo[]> {
  const transport = options.transport ?? xhrTransport;
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const ctx: ErrorContext = {provider: config.name, model: tr('remoto.la_lista_de_modelos'), secret: config.apiKey};

  let status = 0;
  let retryAfter: string | null = null;
  let body = '';
  let timedOut = false;

  const call = transport(
    {method: 'GET', url: `${baseUrl}/models`, headers: headersFor(config, 'application/json')},
    {
      onHead(code, header) {
        status = code;
        retryAfter = header('retry-after');
      },
      onText(text) {
        body += text;
      },
    },
  );
  const timer = setTimeout(() => {
    timedOut = true;
    call.abort();
  }, options.idleTimeoutMs ?? LIST_TIMEOUT_MS);

  try {
    await call.done;
  } catch {
    throw new ProviderError('network', tr('remoto.sin_conexion_con', {nombre: config.name}));
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) {
    throw new ProviderError('timeout', tr('remoto.no_respondio_a_tiempo', {nombre: config.name}));
  }
  if (status < 200 || status >= 300) {
    throw classifyHttpError(status, body, retryAfter, ctx);
  }
  try {
    return parseModelList(JSON.parse(body));
  } catch {
    throw new ProviderError(
      'protocol',
      tr('remoto.devolvio_una_lista_de_modelos', {nombre: config.name}),
    );
  }
}
