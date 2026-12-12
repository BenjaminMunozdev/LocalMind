/**
 * Motor LiteRT-LM: un .litertlm a través del módulo nativo LocalMindLiteRt.
 *
 * Mismo contrato que llama.rn, así que el turno no distingue quién responde.
 * Lo que cambia por dentro:
 *
 * - La conversación vive en el motor, con su caché KV. Si el historial que
 *   llega empieza por lo que el motor ya tiene, solo se manda el último
 *   mensaje; si no (ventana deslizante, otra conversación, otro system prompt
 *   u otra temperatura), se rehace la conversación con el historial entero.
 * - La plantilla de chat la pone el propio .litertlm; no hay ruta heredada.
 * - La ventana (`maxNumTokens`) se reserva entera al cargar, y la caché KV no
 *   crece después: lo que no quepa ahí, no cabe.
 * - Las herramientas del contrato se ignoran por ahora. El módulo nativo ya
 *   crea la conversación por un sitio donde LiteRT-LM acepta `tools`.
 */

import {DeviceEventEmitter, NativeModules} from 'react-native';
import type {
  ChatDelta,
  ChatEngine,
  ChatMessage,
  ChatRequest,
  ChatResult,
} from '../chat/types';
import type {LocalMemory} from './gguf';
import {readMemoryInfo} from '../deviceMemory';
import {
  clearGpuFailed,
  loadBackendChoice,
  markGpuFailed,
  saveBackendChoice,
} from '../storage';
import {estimateLiteRtGpuNeedBytes, planLiteRtLoad, strainsGpu} from './loadPlan';

/* ─── Módulo nativo ─── */

interface LiteRtLoadResult {
  backend: 'gpu' | 'cpu';
  /** Número de esta carga en el nativo; su release solo cierra esta. */
  engineId?: number;
  gpuError?: string;
  maxNumTokens?: number;
  /** El modelo trae codificador de imágenes y quedó cargado. */
  vision?: boolean;
  visionError?: string;
}

interface LiteRtTurnResult {
  interrupted: boolean;
  chunks: number;
  ttftMs?: number;
  decodeMs?: number;
  decodeTokens?: number;
  decodeTokensPerSecond?: number;
  prefillTokens?: number;
  prefillTokensPerSecond?: number;
  contextTokens?: number;
}

interface LiteRtNative {
  load(
    path: string,
    options: {maxNumTokens: number; preferGpu: boolean; vision: boolean},
  ): Promise<LiteRtLoadResult>;
  reset(options: {
    systemPrompt: string;
    history: NativeMessage[];
    temperature: number;
    topK: number;
    topP: number;
  }): Promise<void>;
  send(
    text: string,
    options: {enableThinking: boolean; images?: string[]},
  ): Promise<LiteRtTurnResult>;
  stop(): Promise<void>;
  /** -1 suelta lo que haya; un número, solo esa carga si sigue vigente. */
  release(engineId: number): Promise<void>;
}

export const LITERT_DELTA_EVENT = 'LocalMindLiteRtDelta';

function nativeModule(): LiteRtNative {
  const native = NativeModules.LocalMindLiteRt as LiteRtNative | undefined;
  if (!native) {
    throw new Error('Este binario no trae LiteRT-LM: no puede abrir modelos .litertlm');
  }
  return native;
}

/* ─── Formato ─── */

/** Extensión de los modelos de LiteRT-LM. */
export const LITERT_EXTENSION = '.litertlm';

export function isLiteRtModel(path: string): boolean {
  return path.toLowerCase().endsWith(LITERT_EXTENSION);
}

/* ─── Ventana ─── */

/**
 * Ventana automática. Más chica que en llama.rn: LiteRT-LM reserva la caché
 * entera al cargar, y en GPU esa memoria no se comparte con nada.
 */
/**
 * Los .litertlm «-gpu» vienen compilados solo para GPU: en CPU no cargan
 * ("tf_lite_prefill_decode not found in the model").
 */
export function isGpuOnlyModel(path: string): boolean {
  return /-gpu\.litertlm$/i.test(path);
}

export const LITERT_AUTO_CTX = 4096;
export const LITERT_AUTO_CTX_LOW = 2048;

/** Muestreo recomendado para Gemma, que es casi todo lo que hay en .litertlm. */
const TOP_K = 64;
const TOP_P = 0.95;

/* ─── Motor ─── */

export interface LiteRtEngine extends ChatEngine {
  readonly kind: 'local';
  readonly runtime: 'litert';
  /** La plantilla la pone siempre el modelo: no hay ruta heredada. */
  readonly usingJinja: true;
  readonly gpu: boolean;
  /** Por qué no se usó la GPU, si se pidió y falló. */
  readonly gpuError: string | null;
  readonly contextTokens: number;
  readonly memory: LocalMemory;
}

/** Cómo quedó la conversación del motor, para saber si se puede seguir. */
interface Synced {
  key: string;
  messages: ChatMessage[];
}

interface NativeMessage {
  role: string;
  content: string;
  images?: string[];
}

function imagesOf(message: ChatMessage): string[] {
  return message.role === 'user' ? message.images ?? [] : [];
}

/** Para el nativo. Las imágenes, solo si el motor cargó con visión. */
function plain(message: ChatMessage, vision: boolean): NativeMessage {
  const images = vision ? imagesOf(message) : [];
  return {
    role: message.role,
    content: message.content ?? '',
    ...(images.length > 0 ? {images} : {}),
  };
}

function sameMessages(a: ChatMessage[], b: ChatMessage[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (m, i) =>
        m.role === b[i].role &&
        (m.content ?? '') === (b[i].content ?? '') &&
        imagesOf(m).join('\n') === imagesOf(b[i]).join('\n'),
    )
  );
}

/** Sin cuenta del motor: unos cuatro caracteres por token. */
function estimateTokens(messages: ChatMessage[], reply: string): number {
  const chars = messages.reduce((n, m) => n + (m.content ?? '').length, 0) + reply.length;
  return Math.round(chars / 4);
}

/** El motor se quedó sin ventana; sus mensajes lo dicen así. */
function isContextFull(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '').toLowerCase();
  return /token/.test(msg) && /(max|exceed|limit|full|too long)/.test(msg);
}

function createLiteRtEngine(
  native: LiteRtNative,
  loaded: LiteRtLoadResult,
  contextTokens: number,
  memory: LocalMemory,
): LiteRtEngine {
  let synced: Synced | null = null;
  let inFlight: Promise<void> | null = null;

  const run = async (
    request: ChatRequest,
    onDelta: (delta: ChatDelta) => void,
  ): Promise<ChatResult> => {
    const [head, ...tail] = request.messages;
    const system = head?.role === 'system' ? head.content : '';
    const rest = head?.role === 'system' ? tail : request.messages;
    const last = rest[rest.length - 1];
    if (!last || last.role === 'assistant') {
      throw new Error('no hay mensaje del usuario que responder');
    }
    const prefix = rest.slice(0, -1);
    const key = JSON.stringify({system, temperature: request.temperature});

    if (!synced || synced.key !== key || !sameMessages(synced.messages, prefix)) {
      synced = null;
      await native.reset({
        systemPrompt: system,
        history: prefix.map(m => plain(m, loaded.vision === true)),
        temperature: request.temperature,
        topK: TOP_K,
        topP: TOP_P,
      });
    }

    let content = '';
    let reasoning = '';
    const sub = DeviceEventEmitter.addListener(
      LITERT_DELTA_EVENT,
      (delta: {content?: string; thought?: string}) => {
        if (delta.thought) {
          reasoning += delta.thought;
          onDelta({reasoningSoFar: reasoning});
        }
        if (delta.content) {
          content += delta.content;
          onDelta({content: delta.content});
        }
      },
    );

    let turn: LiteRtTurnResult;
    try {
      const images = loaded.vision ? imagesOf(last) : [];
      turn = await native.send(last.content ?? '', {
        enableThinking: request.enableThinking ?? false,
        ...(images.length > 0 ? {images} : {}),
      });
    } catch (err) {
      synced = null;
      if (!isContextFull(err)) {
        throw err;
      }
      // Lo escrito hasta ahora se queda; el turno dice por qué paró.
      return {
        content,
        reasoning,
        toolCalls: [],
        interrupted: false,
        stopReason: 'contextFull',
        contextTokens,
        timing: {tokensPerSecond: 0, msPerToken: 0, promptMs: 0, tokensPredicted: 0},
      };
    } finally {
      sub.remove();
    }

    // Un turno cortado deja en el motor una respuesta a medias que el
    // historial no guarda igual: la próxima vez se rehace.
    synced = turn.interrupted
      ? null
      : {key, messages: [...prefix, last, {role: 'assistant', content}]};

    const tokens = turn.decodeTokens ?? turn.chunks;
    const decodeSeconds = (turn.decodeMs ?? 0) / 1000;
    const tokensPerSecond =
      turn.decodeTokensPerSecond ??
      (decodeSeconds > 0 && tokens > 1 ? (tokens - 1) / decodeSeconds : 0);
    return {
      content,
      reasoning,
      toolCalls: [],
      interrupted: turn.interrupted,
      stopReason: 'eos',
      contextTokens: turn.contextTokens ?? estimateTokens(request.messages, content),
      timing: {
        tokensPerSecond,
        msPerToken: tokensPerSecond > 0 ? 1000 / tokensPerSecond : 0,
        promptMs: turn.ttftMs ?? 0,
        tokensPredicted: tokens,
        promptTokens: turn.prefillTokens,
        promptPerSecond: turn.prefillTokensPerSecond,
      },
    };
  };

  return {
    kind: 'local',
    runtime: 'litert',
    usingJinja: true,
    gpu: loaded.backend === 'gpu',
    gpuError: loaded.gpuError ?? null,
    acceptsImages: loaded.vision === true,
    contextTokens,
    memory,

    complete(request, onDelta) {
      const turn = run(request, onDelta);
      const settled = turn.then(
        () => {},
        () => {},
      );
      inFlight = settled;
      settled.then(() => {
        if (inFlight === settled) {
          inFlight = null;
        }
      });
      return turn;
    },

    // cancelProcess: `send` resuelve con interrupted, no rechaza.
    stop: () => native.stop(),

    whenIdle: () => inFlight ?? Promise.resolve(),

    // El nativo guarda un solo motor: con el número, soltar esta carga tarde
    // (ya reemplazada por otra) no cierra la que la reemplazó.
    release: async () => {
      synced = null;
      await native.release(loaded.engineId ?? -1);
    },
  };
}

/**
 * Un .litertlm compilado solo para GPU (los "-gpu") no trae la variante de
 * CPU, y LiteRT-LM lo dice así: "tf_lite_prefill_decode not found in the
 * model". Eso se traduce a algo que se pueda entender y resolver.
 */
function explainLoadError(err: unknown, triedGpu: boolean): Error {
  const message = String((err as any)?.message ?? err ?? '');
  if (!/not found in the model/i.test(message)) {
    return err instanceof Error ? err : new Error(message);
  }
  return new Error(
    triedGpu
      ? 'este .litertlm solo corre en GPU, y la GPU falló. ' +
          'para usarlo en CPU hace falta la versión genérica del modelo (sin "-gpu")'
      : 'este .litertlm solo corre en GPU, y esta carga iba en CPU porque la ' +
          'anterior cerró la app. vuelve a cargarlo desde modelos para ' +
          'intentarlo en GPU, o usa la versión genérica (sin "-gpu")',
  );
}

/**
 * Carga un .litertlm. GPU primero salvo `safe` (la carga anterior de este
 * archivo cerró la app) o `gpuFailed` (ya falló antes en este equipo); si la
 * GPU falla ahora, el nativo carga en CPU y lo dice.
 */
export async function loadLiteRtEngine(
  path: string,
  options: {
    lowMemory: boolean;
    contextTokens: number | null;
    safe?: boolean;
    gpuFailed?: boolean;
    modelBytes?: number | null;
    availBytes?: number | null;
  },
): Promise<LiteRtEngine> {
  const native = nativeModule();
  const nCtx =
    options.contextTokens ?? (options.lowMemory ? LITERT_AUTO_CTX_LOW : LITERT_AUTO_CTX);
  const modelBytes = options.modelBytes ?? null;
  const availBytes = options.availBytes ?? null;
  const plan = planLiteRtLoad({modelBytes, availBytes, nCtx});
  const preferGpu = !options.safe && !options.gpuFailed;
  let loaded: LiteRtLoadResult;
  try {
    // El nativo solo la activa si el archivo trae codificador de imágenes.
    loaded = await native.load(path, {maxNumTokens: nCtx, preferGpu, vision: true});
  } catch (err) {
    throw explainLoadError(err, preferGpu);
  }
  return createLiteRtEngine(native, loaded, loaded.maxNumTokens ?? nCtx, {
    fits: plan.fits,
    needBytes: plan.needBytes,
    availBytes,
    // Los pesos están cargados, no mapeados: al soltarlo vuelven todos.
    releasableBytes: modelBytes ?? 0,
  });
}

/* ─── CPU o GPU, recordado por archivo ─── */

export interface GpuStrain {
  needBytes: number;
  /** Archivo «-gpu»: no hay CPU que ofrecer. */
  gpuOnly: boolean;
}

/**
 * Si este .litertlm dejaría al teléfono sin reserva en GPU (ver
 * strainsGpu), cuánto pide. null si no es un .litertlm o no aprieta.
 */
export async function liteRtGpuStrain(
  sizeBytes: number,
  path: string,
  contextTokens: number | null,
  lowMemory: boolean,
): Promise<GpuStrain | null> {
  if (!isLiteRtModel(path) || !(sizeBytes > 0)) {
    return null;
  }
  const info = await readMemoryInfo();
  if (!info?.totalBytes) {
    return null;
  }
  // La misma ventana que usará la carga (ver loadLiteRtEngine).
  const nCtx = contextTokens ?? (lowMemory ? LITERT_AUTO_CTX_LOW : LITERT_AUTO_CTX);
  const needBytes = estimateLiteRtGpuNeedBytes(sizeBytes, nCtx, path);
  if (!strainsGpu(needBytes, info.totalBytes)) {
    return null;
  }
  return {needBytes, gpuOnly: isGpuOnlyModel(path)};
}

/**
 * Si esta carga va a CPU porque lo eligió el usuario en el aviso de GPU,
 * ahora (`cpu`) o antes. Lo de ahora se guarda: las cargas automáticas (el
 * arranque, la vuelta de segundo plano) lo respetan.
 */
export function liteRtChoosesCpu(path: string, cpu: boolean | undefined): boolean {
  if (cpu !== undefined) {
    saveBackendChoice(path, cpu ? 'cpu' : 'gpu');
    return cpu;
  }
  return loadBackendChoice(path) === 'cpu';
}

/**
 * Apunta cómo le fue a la GPU. Si falló, la próxima carga de este archivo va
 * directo a CPU; si ya se cargó en CPU una vez tras el fallo, la próxima
 * prueba la GPU otra vez, por si lo que faltaba era memoria.
 */
export function rememberLiteRtGpu(path: string, engine: LiteRtEngine): void {
  if (engine.gpuError) {
    markGpuFailed(path);
  } else if (!engine.gpu) {
    clearGpuFailed(path);
  }
}
