/**
 * Errores de un proveedor remoto, ya traducidos a lo que el usuario necesita
 * saber y a lo que el turno necesita decidir.
 *
 * El mensaje va en el tono de los avisos de sistema del chat. Nunca incluye
 * cabeceras, y cualquier eco de la clave en el cuerpo se tapa antes de
 * mostrarlo: un proveedor que devuelva la petición en el error no debe poder
 * dejar la clave en el transcript guardado.
 */

import {tr} from '../i18n';

export type ProviderErrorKind =
  /** 401/403: la clave no vale o no tiene permiso. */
  | 'auth'
  /** 402: sin saldo. */
  | 'credits'
  /** 404: modelo desconocido, o una URL base que no es la de la API. */
  | 'notFound'
  /** 429: demasiadas peticiones. */
  | 'rateLimit'
  /** La conversación no cabe en la ventana del modelo. */
  | 'contextLength'
  /** Cualquier otro 4xx. */
  | 'badRequest'
  /** 5xx. */
  | 'server'
  /** Sin respuesta: DNS, TLS, conexión caída. */
  | 'network'
  /** La conexión sigue abierta pero no llega nada. */
  | 'timeout'
  /** El proveedor abrió el stream y lo cerró con un error o sin terminar. */
  | 'stream'
  /** La respuesta no tiene la forma del protocolo. */
  | 'protocol'
  /** La configuración del proveedor no sirve. */
  | 'config';

export interface ContextLimit {
  /** Ventana del modelo, si el proveedor la dice. */
  max?: number;
  /** Tokens que pedía la conversación, si el proveedor los dice. */
  requested?: number;
}

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  /** Segundos que pide esperar un 429, si los dice. */
  readonly retryAfterSec?: number;
  /** Solo en 'contextLength'. */
  readonly contextLimit?: ContextLimit;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    extra: {
      status?: number;
      retryAfterSec?: number;
      contextLimit?: ContextLimit;
    } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = extra.status;
    this.retryAfterSec = extra.retryAfterSec;
    this.contextLimit = extra.contextLimit;
  }
}

/* ─── Limpieza ─── */

/** Largo máximo del detalle que se enseña: es un aviso, no un volcado. */
const MAX_DETAIL = 200;

/**
 * Tapa la clave donde aparezca. Una clave muy corta no se busca: taparía
 * trozos de texto legítimo y no es una clave real de ningún proveedor.
 */
export function scrubSecret(text: string, secret: string | null): string {
  if (!secret || secret.length < 8) {
    return text;
  }
  return text.split(secret).join('[clave]');
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_DETAIL ? `${flat.slice(0, MAX_DETAIL)}…` : flat;
}

/* ─── Cuerpo del error ─── */

interface ErrorBody {
  message: string;
  code: string | null;
  type: string | null;
}

/**
 * Lee el error que devuelva el proveedor. La forma de OpenAI es
 * `{error: {message, code, type}}`; otros compatibles mandan `{error: "…"}`,
 * `{message: "…"}` o un array con uno de esos. Si no es JSON, el texto crudo.
 */
export function parseErrorBody(raw: string): ErrorBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {message: raw, code: null, type: null};
  }
  if (Array.isArray(parsed)) {
    parsed = parsed[0];
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return {message: raw, code: null, type: null};
  }
  const top = parsed as Record<string, unknown>;
  const inner =
    typeof top.error === 'object' && top.error !== null
      ? (top.error as Record<string, unknown>)
      : top;
  const message =
    typeof inner.message === 'string'
      ? inner.message
      : typeof top.error === 'string'
      ? top.error
      : raw;
  const code =
    typeof inner.code === 'string' || typeof inner.code === 'number'
      ? String(inner.code)
      : null;
  const type = typeof inner.type === 'string' ? inner.type : null;
  return {message, code, type};
}

/* ─── Ventana excedida ─── */

/**
 * No hay un código común: OpenAI y Groq mandan `context_length_exceeded`, y
 * el resto solo lo dice en el texto. Cada patrón corresponde a una redacción
 * real de algún proveedor.
 */
const CONTEXT_PATTERNS = [
  // OpenAI, OpenRouter, vLLM: "maximum context length is 8192 tokens"
  /maximum context length/i,
  // Anthropic a través de OpenRouter: "prompt is too long: 210000 tokens > 200000 maximum"
  /prompt is too long/i,
  // Gemini: "The input token count (X) exceeds the maximum number of tokens allowed (Y)"
  /input token count.*exceeds/i,
  // Groq y otros: "Please reduce the length of the messages"
  /reduce the length of the messages/i,
  /context[ _-]?(length|window).*(exceed|too (long|large)|limit)/i,
  /(exceed|too (long|large)).*context[ _-]?(length|window)/i,
];

function toInt(text: string | undefined): number | undefined {
  if (!text) {
    return undefined;
  }
  const n = Number(text.replace(/[,_.\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Saca de la redacción la ventana y lo pedido, si están. Son las cifras que
 * permiten recortar lo justo en vez de a ciegas.
 */
function extractLimit(message: string): ContextLimit {
  // "maximum context length is 8192 tokens. However, your messages resulted
  // in 9000 tokens" / "…However, you requested about 140000 tokens"
  const max1 = message.match(/maximum context length is ([\d,]+)/i);
  const req1 = message.match(
    /(?:resulted in|requested(?: about)?)\s+([\d,]+)\s+tokens/i,
  );
  if (max1 || req1) {
    return {max: toInt(max1?.[1]), requested: toInt(req1?.[1])};
  }
  // "prompt is too long: 210000 tokens > 200000 maximum"
  const gt = message.match(/([\d,]+)\s+tokens\s*>\s*([\d,]+)/i);
  if (gt) {
    return {requested: toInt(gt[1]), max: toInt(gt[2])};
  }
  // "input token count (X) exceeds the maximum number of tokens allowed (Y)"
  const gem = message.match(
    /token count \(?([\d,]+)\)?.*allowed \(?([\d,]+)\)?/i,
  );
  if (gem) {
    return {requested: toInt(gem[1]), max: toInt(gem[2])};
  }
  return {};
}

export function isContextLengthError(body: ErrorBody): boolean {
  if (body.code === 'context_length_exceeded') {
    return true;
  }
  return CONTEXT_PATTERNS.some(re => re.test(body.message));
}

/* ─── Clasificación ─── */

export interface ErrorContext {
  /** Nombre visible del proveedor, para el mensaje. */
  provider: string;
  model: string;
  /** Para taparla si el proveedor la devuelve en el cuerpo. */
  secret: string | null;
}

/** Retry-After en segundos. La forma de fecha HTTP no se usa en estas APIs. */
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  const n = Number(value.trim());
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}

function contextMessage(ctx: ErrorContext, limit: ContextLimit): string {
  const numbers =
    limit.max && limit.requested
      ? tr('remoto.pide_tokens_de', {pide: limit.requested, max: limit.max})
      : limit.max
      ? tr('remoto.la_ventana_es_de_tokens', {max: limit.max})
      : '';
  return tr('remoto.la_conversacion_no_cabe_en', {modelo: ctx.model, detalle: numbers});
}

/** Traduce una respuesta HTTP no satisfactoria. */
export function classifyHttpError(
  status: number,
  rawBody: string,
  retryAfter: string | null,
  ctx: ErrorContext,
): ProviderError {
  const body = parseErrorBody(scrubSecret(rawBody, ctx.secret));
  const detail = clip(body.message);
  const {provider, model} = ctx;
  const tail = detail ? `: ${detail}` : '';

  // Antes que el resto de 4xx: es el error que más se ve con modelos de
  // ventana chica, y el único que el turno sabe arreglar solo.
  if ((status === 400 || status === 413) && isContextLengthError(body)) {
    const contextLimit = extractLimit(body.message);
    return new ProviderError('contextLength', contextMessage(ctx, contextLimit), {
      status,
      contextLimit,
    });
  }
  if (status === 401 || status === 403) {
    return new ProviderError(
      'auth',
      tr('remoto.rechazo_la_clave', {proveedor: provider, estado: status, detalle: tail}),
      {status},
    );
  }
  if (status === 402) {
    return new ProviderError(
      'credits',
      tr('remoto.no_tiene_saldo_para_esta', {proveedor: provider, detalle: tail}),
      {status},
    );
  }
  if (status === 404) {
    return new ProviderError(
      'notFound',
      tr('remoto.no_encuentra_404_revisa_el', {proveedor: provider, modelo: model, detalle: tail}),
      {status},
    );
  }
  if (status === 429) {
    const retryAfterSec = parseRetryAfter(retryAfter);
    const wait = retryAfterSec !== undefined ? tr('remoto.reintenta_en_s', {s: retryAfterSec}) : '';
    return new ProviderError(
      'rateLimit',
      tr('remoto.limita_las_peticiones_429', {proveedor: provider, detalle: wait}),
      {status, retryAfterSec},
    );
  }
  if (status >= 500) {
    return new ProviderError(
      'server',
      tr('remoto.fallo_al_responder', {proveedor: provider, estado: status, detalle: tail}),
      {status},
    );
  }
  return new ProviderError(
    'badRequest',
    tr('remoto.rechazo_la_peticion', {proveedor: provider, estado: status, detalle: tail}),
    {status},
  );
}

/**
 * Error dentro de un stream ya abierto: el proveedor respondió 200 y luego
 * mandó un objeto `error`. OpenRouter lo hace cuando el modelo de destino
 * falla a mitad de respuesta.
 */
export function classifyStreamError(
  payload: unknown,
  ctx: ErrorContext,
): ProviderError {
  const raw = scrubSecret(JSON.stringify(payload ?? ''), ctx.secret);
  const body = parseErrorBody(raw);
  if (isContextLengthError(body)) {
    const contextLimit = extractLimit(body.message);
    return new ProviderError('contextLength', contextMessage(ctx, contextLimit), {
      contextLimit,
    });
  }
  const detail = clip(body.message);
  return new ProviderError(
    'stream',
    tr('remoto.corto_la_respuesta', {proveedor: ctx.provider, detalle: detail ? `: ${detail}` : ''}),
  );
}
