/**
 * Motor local: un .gguf mapeado en memoria a través de llama.rn.
 *
 * Todo lo que sabe de llama.rn vive aquí —parámetros de carga, la sonda de la
 * plantilla, las stop words, el reparto de tokens entre respuesta y
 * razonamiento—, detrás del mismo contrato que cualquier otro motor. El turno
 * no distingue quién le responde.
 */

import {
  initLlama,
  type LlamaContext,
  type NativeCompletionResult,
  type RNLlamaOAICompatibleMessage,
  type TokenData,
} from 'llama.rn';
import type {
  ChatDelta,
  ChatEngine,
  ChatMessage,
  ChatRequest,
  ChatResult,
  StopReason,
  ToolCall,
} from '../chat/types';
import {
  estimateReleasableBytes,
  planLean,
  planLoad,
  UBATCH_LEAN,
  type ExpertBytes,
  type LoadPlan,
} from './loadPlan';
import {tr} from '../i18n';
import {prepare, prepareChat, recoverChat} from './prepared';

/* ─── Carga ─── */

/**
 * Ventana por defecto. 2048 se llenaba en una docena de mensajes. El detector
 * de RAM pone el techo según el equipo, y la memoria libre la baja de ahí
 * hasta AUTO_CTX_MIN si el modelo no cabe.
 */
/** El dispositivo CPU de ggml, por nombre: así llama.rn no añade la GPU. */
const CPU_ONLY = ['CPU'];

export const AUTO_CTX = 8192;
export const AUTO_CTX_LOW = 4096;
export const AUTO_CTX_MIN = 2048;

interface MemoryInput {
  modelBytes: number | null;
  availBytes: number | null;
  experts?: ExpertBytes | null;
}

/**
 * Ventana automática: la más grande, desde el techo del equipo, con la que el
 * modelo cabe en la memoria libre. Si no cabe ni con la mínima, la mínima: es
 * la que menos aprieta, y el aviso lo da quien carga. La preferencia del
 * usuario no se toca.
 *
 * Un MoE prefiere una ventana menor si así cabe entero: leer los expertos del
 * almacenamiento cuesta mucho más que la ventana.
 */
function chooseContext(
  isLowMemory: boolean,
  contextTokens: number | null,
  memory: MemoryInput,
): {nCtx: number; plan: LoadPlan} {
  if (contextTokens != null) {
    return {nCtx: contextTokens, plan: planLoad({...memory, nCtx: contextTokens})};
  }
  const top = isLowMemory ? AUTO_CTX_LOW : AUTO_CTX;
  const ladder = [top, ...[AUTO_CTX_LOW, AUTO_CTX_MIN].filter(c => c < top)];
  for (const experts of memory.experts ? [null, memory.experts] : [null]) {
    for (const nCtx of ladder) {
      const plan = planLoad({...memory, experts, nCtx});
      if (plan.fits) {
        return {nCtx, plan};
      }
    }
  }
  const nCtx = ladder[ladder.length - 1];
  return {nCtx, plan: planLoad({...memory, nCtx})};
}

/**
 * Init params por nivel de memoria. `contextTokens` es la preferencia del
 * usuario: si la hay manda sobre el automático, y si el contexto no cabe en
 * RAM sigue existiendo el intento de reserva.
 *
 * El repack, el micro-lote y la ventana automática los decide la memoria
 * libre (ver loadPlan). La reserva va siempre en el modo que menos ocupa.
 *
 * Siempre en CPU. llama.rn usa la GPU por OpenCL en cuanto puede abrir
 * libOpenCL.so, y desde que el manifiesto la declara (para LiteRT) puede.
 * Su backend OpenCL solo rinde con Q4_0 y Q6_K; con el resto, que es casi
 * todo lo que se descarga (Q4_K_M y similares), el Nemotron bajó a 0,3
 * tok/s en el POCO F6. En CPU es lo medido: Qwen3.5-4B Q4_K_M a 8 tok/s.
 *
 * n_gpu_layers 0 no basta: la GPU sigue registrada como dispositivo del
 * modelo, llama.cpp le pasa igual las operaciones de lotes grandes (el
 * prompt) y llama.rn informa gpu: true. Hace falta la lista de dispositivos
 * explícita: en llama.rn 0.12.5, `no_gpu_devices` solo filtra esa lista, y
 * sin ella llama.cpp usa todos los que hay (medido: seguía en "gpu").
 *
 * `lazy_experts` lo agrega patches/llama.rn.patch: no es de llama.rn.
 */
function getInitParams(
  isLowMemory: boolean,
  contextTokens: number | null,
  memory: MemoryInput,
) {
  const {nCtx, plan} = chooseContext(isLowMemory, contextTokens, memory);
  return {
    plan,
    primary: {
      n_ctx: nCtx,
      n_batch: isLowMemory ? 512 : 1024,
      n_ubatch: plan.nUbatch,
      no_extra_bufts: !plan.repack,
      lazy_experts: !!plan.fromStorage,
      n_gpu_layers: 0,
      no_gpu_devices: true,
      devices: CPU_ONLY,
      use_mlock: false,
      use_mmap: true,
    },
    fallback: {
      n_ctx: isLowMemory ? 1024 : 2048,
      n_batch: 256,
      n_ubatch: UBATCH_LEAN,
      no_extra_bufts: true,
      lazy_experts: !!plan.fromStorage,
      n_gpu_layers: 0,
      no_gpu_devices: true,
      devices: CPU_ONLY,
      use_mlock: false,
      use_mmap: true,
    },
  };
}

/* ─── Generación ─── */

/**
 * Con jinja los tokens de fin salen de los metadatos del modelo, así que esta
 * lista solo actúa de red por si la plantilla no los declara. Era larga
 * cuando formábamos el prompt a mano; una stop word de más corta respuestas
 * legítimas, así que se queda en el mínimo.
 */
const STOP_WORDS_JINJA = ['</s>'];

/**
 * Un bloque de razonamiento vacío al principio de la respuesta. Con el
 * razonamiento apagado, la plantilla de Qwen3.5 ya cierra uno vacío al final
 * del prompt, y aun así el modelo a veces escribe otro: el parser de llama.rn
 * lo deja en el contenido y se veía "<think></think>" literal.
 */
const EMPTY_THINK = /^\s*<think>\s*<\/think>\s*/;

/** Si el texto puede ser todavía el comienzo de un bloque vacío. */
function maybeEmptyThink(text: string): boolean {
  const t = text.trimStart();
  if (!t) {
    return false;
  }
  if ('<think>'.startsWith(t)) {
    return true;
  }
  const rest = t.match(/^<think>\s*([\s\S]*)$/);
  return rest !== null && '</think>'.startsWith(rest[1]);
}

/**
 * El contenido sin ese bloque. Mientras llega, lo que podría ser su comienzo
 * se retiene en vez de mostrarse y borrarse después.
 */
export function visibleContent(text: string, streaming: boolean): string {
  if (streaming && maybeEmptyThink(text)) {
    return '';
  }
  return text.replace(EMPTY_THINK, '');
}

/**
 * Con el razonamiento apagado, la respuesta se escribe tras un bloque vacío que
 * la plantilla quita al pasarla al historial: el prompt cambiaba ahí y se
 * releía. Esto lo deja en las plantillas que lo permiten (Qwen3.6 sí, 3.5 no).
 */
const thinkingFor = (request: ChatRequest) =>
  request.enableThinking
    ? {enable_thinking: true}
    : {enable_thinking: false, chat_template_kwargs: {preserve_reasoning: true}};

/** Un chat sin guardar se lee si sigue abierto tras esto: pasar por él no calienta. */
const READ_OPENED_MS = 3000;

/** Ruta heredada, sin plantilla del modelo: aquí sí hacen falta todas. */
const STOP_WORDS = [
  '</s>', '<|end|>', '<|eot_id|>', '<|end_of_text|>',
  '<|im_end|>', '<|EOT|>', '<|END_OF_TURN_TOKEN|>',
  '<|end_of_turn|>', '<|endoftext|>',
];

const COMPLETION_PARAMS = {
  /**
   * Sin tope. Un tope fijo cortaba a media línea, y el modelo lee su propia
   * respuesta truncada en el turno siguiente como un fallo y se disculpa.
   * -1 es infinito en llama.rn: genera hasta fin de secuencia o hasta agotar
   * la ventana, que es el límite honesto.
   */
  n_predict: -1,
  top_p: 0.95,
  top_k: 40,
  min_p: 0.05,
};

/**
 * Motivo del corte, leído del resultado nativo. No se infiere del texto.
 * Las interrupciones no cuentan: quién la pidió solo lo sabe el turno.
 */
function naturalStopReason(
  result: NativeCompletionResult,
): Exclude<StopReason, 'stopped'> {
  if (result.context_full) {
    return 'contextFull';
  }
  if (result.stopped_eos) {
    return 'eos';
  }
  if (result.stopped_word || result.stopping_word) {
    return 'word';
  }
  if (result.stopped_limit) {
    return 'limit';
  }
  return 'eos';
}

/**
 * El historial ya tiene la forma que espera la plantilla jinja, herramientas
 * incluidas: llama.rn lo serializa entero. Su tipo solo declara `role` y
 * `content`, así que lo único que hay que tocar es un contenido nulo. Un
 * mensaje que ya encaja pasa tal cual, sin copiarlo.
 */
/**
 * Las imágenes primero y después el texto, en el formato de partes de
 * OpenAI que entiende llama.rn. Sin lector de imágenes (mmproj) cargado no
 * las lee: va solo el texto.
 */
function toLlamaMessage(message: ChatMessage, vision: boolean): RNLlamaOAICompatibleMessage {
  if (message.role === 'user' && message.images) {
    if (vision && message.images.length > 0) {
      return {
        role: 'user',
        content: [
          ...message.images.map(url => ({type: 'image_url', image_url: {url}})),
          {type: 'text', text: message.content},
        ],
      };
    }
    const text = {...message};
    delete text.images;
    return text as RNLlamaOAICompatibleMessage;
  }
  if (message.content === null) {
    return {...message, content: ''} as RNLlamaOAICompatibleMessage;
  }
  return message as RNLlamaOAICompatibleMessage;
}

function toToolCalls(result: NativeCompletionResult): ToolCall[] {
  return (result.tool_calls ?? []).map((call, i) => ({
    id: call.id ?? `call_${i}`,
    type: 'function',
    function: {name: call.function.name, arguments: call.function.arguments},
  }));
}

/* ─── Motor ─── */

export interface LocalEngine extends ChatEngine {
  readonly kind: 'local';
  /** Quién ejecuta el modelo: llama.rn (.gguf) o LiteRT-LM (.litertlm). */
  readonly runtime: 'llama';
  /**
   * Si el contexto acepta la plantilla jinja del propio .gguf. Con false se
   * usa la ruta heredada: sin razonamiento separado y con las stop words a
   * mano.
   */
  readonly usingJinja: boolean;
  readonly gpu: boolean;
  /** n_ctx efectivo: el primario, o el de reserva si aquel no cupo en RAM. */
  readonly contextTokens: number;
  readonly memory: LocalMemory;
  /** Con un mmproj cargado, lee imágenes. */
  readonly acceptsImages: boolean;
  /** Por qué no cargó el mmproj pedido, si falló. */
  readonly visionError: string | null;
  /**
   * Carga (o con null, suelta) el mmproj sin recargar el modelo. Si falla,
   * queda sin lector y lo dice `visionError`.
   */
  setVision(mmprojPath: string | null): Promise<boolean>;
  /** Lo que lee lo guarda en disco (ver prepared.ts). */
  prepare(request: ChatRequest, opening?: boolean): Promise<void>;
}

/** Lo que va en el lugar del mensaje del usuario para hallar dónde empieza. */
const USER_MARK = 'LOCALMIND-MENSAJE';

/**
 * El comienzo del prompt que no depende del mensaje, cortado justo antes de
 * un token especial: en otro punto, los tokens podrían juntarse distinto con
 * lo que sigue. Null si la plantilla no deja un corte así.
 */
export function preparedPrefix(prompt: string, system: string): string | null {
  const user = prompt.lastIndexOf(USER_MARK);
  const prefix = user < 0 ? '' : prompt.slice(0, prompt.lastIndexOf('<', user));
  return system.trim() && prefix.includes(system.trim()) ? prefix : null;
}

/**
 * Tope de tokens por imagen. Los modelos de resolución variable pueden
 * gastar miles; 512 basta para leer una foto y no se come la ventana.
 */
const IMAGE_MAX_TOKENS = 512;

async function initVision(
  context: LlamaContext,
  mmprojPath: string,
): Promise<{ok: boolean; error: string | null}> {
  try {
    // En CPU, como el modelo: la GPU de estos teléfonos no siempre aguanta.
    const ok = await context.initMultimodal({
      path: mmprojPath,
      use_gpu: false,
      image_max_tokens: IMAGE_MAX_TOKENS,
    });
    const enabled = ok && (await context.isMultimodalEnabled());
    return {ok: enabled, error: enabled ? null : tr('motor.no_es_el_lector_de')};
  } catch (err: any) {
    return {ok: false, error: err?.message ?? String(err)};
  }
}

/** Cómo quedó cargado el modelo frente a la memoria libre. */
export interface LocalMemory {
  /** Si la estimación entraba en lo libre. Sin datos, true. */
  fits: boolean;
  /** Estimación de lo que ocupa, en bytes; 0 si no se pudo estimar. */
  needBytes: number;
  /** Memoria libre del sistema al empezar la carga; null si no se leyó. */
  availBytes: number | null;
  /** Un MoE que no cabe entero (ver LoadPlan.fromStorage). */
  fromStorage?: boolean;
  /** Lo que devuelve con seguridad al soltarlo: la copia reordenada. */
  releasableBytes: number;
}

function createLocalEngine(
  context: LlamaContext,
  path: string,
  usingJinja: boolean,
  contextTokens: number,
  memory: LocalMemory,
  initialVision: {ok: boolean; error: string | null},
): LocalEngine {
  let vision = initialVision.ok;
  let visionError = initialVision.error;
  /**
   * Pendiente mientras hay una completion nativa en vuelo. Es lo único que hay
   * que esperar antes de soltar el contexto: liberarlo con la generación
   * dentro de llama.cpp es una carrera. El resto del turno —la búsqueda web,
   * por ejemplo— puede durar lo que quiera y ya sabe sobrevivir a que el
   * contexto desaparezca debajo.
   */
  let inFlight: Promise<void> | null = null;
  /** La lectura anticipada en curso: el contexto solo hace una cosa a la vez. */
  let preparing: Promise<void> | null = null;
  /** La lectura pendiente de un chat recién abierto. */
  let openedTimer: ReturnType<typeof setTimeout> | null = null;
  /** El id del chat que se está leyendo. */
  let readingChat: string | null = null;
  const cancelOpened = () => {
    if (openedTimer) {
      clearTimeout(openedTimer);
      openedTimer = null;
    }
  };
  /** Pidieron parar mientras el mensaje esperaba a esa lectura. */
  let stopped = false;
  /** Suelta al mensaje que espera; la lectura sigue, que al próximo le sirve. */
  let stopWaiting: (() => void) | null = null;

  /**
   * Con jinja manda la plantilla del propio .gguf: de ahí salen los tokens de
   * fin y el bloque de razonamiento, y por eso la lista de stop words se
   * queda en el mínimo. Sin jinja, la ruta heredada las necesita todas.
   */
  const paramsFor = (request: ChatRequest) => ({
    messages: request.messages.map(m => toLlamaMessage(m, vision)),
    ...COMPLETION_PARAMS,
    ...(request.maxTokens ? {n_predict: request.maxTokens} : {}),
    ...(request.grammar ? {grammar: request.grammar} : {}),
    temperature: request.temperature,
    ...(usingJinja
      ? {
          jinja: true,
          ...thinkingFor(request),
          stop: STOP_WORDS_JINJA,
          // Solo si alguien las pide: la plantilla cambia de forma con ellas.
          ...(request.tools ? {tools: request.tools} : {}),
          ...(request.tool_choice
            ? {
                tool_choice:
                  typeof request.tool_choice === 'string'
                    ? request.tool_choice
                    : JSON.stringify(request.tool_choice),
              }
            : {}),
          ...(request.parallel_tool_calls !== undefined
            ? {parallel_tool_calls: request.parallel_tool_calls}
            : {}),
        }
      : {stop: STOP_WORDS}),
  });

  return {
    kind: 'local',
    runtime: 'llama',
    usingJinja,
    gpu: context.gpu,
    contextTokens,
    memory,
    get acceptsImages() {
      return vision;
    },
    get visionError() {
      return visionError;
    },

    prepare(request, opening = false) {
      if (inFlight) {
        return Promise.resolve();
      }
      cancelOpened();
      if (readingChat !== null && readingChat !== (request.chat ?? '')) {
        // Se abrió otro chat: lo que se leía ya no hace falta.
        context.stopCompletion();
      }
      const prefixOf = async (messages: ChatMessage[]) => {
        const {prompt} = await context.getFormattedChat(
          [...messages.map(m => toLlamaMessage(m, false)), {role: 'user', content: USER_MARK}],
          null,
          {jinja: true, ...thinkingFor(request)},
        );
        return preparedPrefix(prompt, messages[0].content ?? '');
      };
      // Encadenada: abrir un chat puede llegar con otra lectura en curso.
      const queue = (job: () => Promise<void>) => {
        const mine: Promise<void> = (preparing ? preparing.then(job) : job()).catch((err: any) => {
          // Sin esto, el primer mensaje las lee como siempre.
          console.warn(`[preparado] ${err?.message ?? err}`);
        }).then(() => {
          if (preparing === mine) {
            preparing = null;
          }
        });
        preparing = mine;
        return mine;
      };
      const readChat = async (chat: string) => {
        readingChat = request.chat ?? '';
        try {
          await prepareChat(context, path, readingChat, chat);
        } finally {
          readingChat = null;
        }
      };
      const readOpened = (chat: string) => {
        cancelOpened();
        openedTimer = setTimeout(() => {
          openedTimer = null;
          queue(() => readChat(chat));
        }, READ_OPENED_MS);
      };
      const run = async () => {
        const system = request.messages[0];
        const hasImages = request.messages.some(m => m.role === 'user' && m.images?.length);
        if (!usingJinja || system?.role !== 'system' || (vision && hasImages)) {
          return;
        }
        if (request.messages.length > 1) {
          const chat = await prefixOf(request.messages);
          if (chat && !opening) {
            await readChat(chat);
            return;
          }
          if (!opening || (chat && (await recoverChat(context, path, request.chat ?? '', chat)))) {
            return;
          }
          if (chat && !inFlight) {
            readOpened(chat);
          }
        }
        // Un chat que no está guardado empieza al menos por las instrucciones.
        const instructions = await prefixOf([system]);
        if (!instructions) {
          return;
        }
        // Se guarda hasta la fecha, para que sirva mañana, y el resto se lee.
        const fixed = system.content.slice(0, request.fixedSystem ?? 0);
        const at = fixed ? instructions.indexOf(fixed) : -1;
        if (at < 0) {
          await prepare(context, path, instructions);
          return;
        }
        await prepare(context, path, instructions.slice(0, at + fixed.length));
        const {timings} = await context.completion({prompt: instructions, n_predict: 0});
        console.info(
          `[preparado] fecha · ${timings?.prompt_n} tok · ${((timings?.prompt_ms ?? 0) / 1000).toFixed(1)} s`,
        );
      };
      return queue(run);
    },

    async setVision(mmprojPath) {
      await preparing;
      if (vision) {
        await context.releaseMultimodal().catch(() => {});
        vision = false;
      }
      visionError = null;
      if (mmprojPath) {
        const result = await initVision(context, mmprojPath);
        vision = result.ok;
        visionError = result.error;
      }
      return vision;
    },

    async complete(request, onDelta: (delta: ChatDelta) => void) {
      /**
       * Reparte cada token entre respuesta y razonamiento.
       *
       * Ojo con la semántica: `content` y `reasoning_content` llegan
       * ACUMULADOS —parseChatOutput parsea todo el texto generado hasta ese
       * momento—, mientras que `token` sí es un delta. Así que el delta de
       * contenido se calcula aquí. Sin jinja no hay parseo y el token crudo es
       * lo único que hay.
       */
      let sent = '';
      const onToken = (data: TokenData) => {
        if (!usingJinja) {
          if (data.token) {
            // `sent` también cuenta aquí: si no, el cierre repetiría todo el
            // texto.
            sent += data.token;
            onDelta({content: data.token});
          }
          return;
        }
        if (data.reasoning_content) {
          onDelta({reasoningSoFar: data.reasoning_content});
        }
        if (data.content !== undefined) {
          const shown = visibleContent(data.content, true);
          const delta = shown.slice(sent.length);
          sent = shown;
          if (delta) {
            onDelta({content: delta});
          }
        }
      };

      let done = () => {};
      inFlight = new Promise<void>(resolve => {
        done = resolve;
      });
      stopped = false;
      cancelOpened();
      const asked = Date.now();
      let waited = 0;
      let result: NativeCompletionResult;
      try {
        if (preparing) {
          const stop = new Promise<void>(resolve => {
            stopWaiting = resolve;
          });
          await Promise.race([preparing, stop]);
          stopWaiting = null;
          waited = Date.now() - asked;
        }
        result = stopped
          ? ({text: '', content: '', interrupted: true} as NativeCompletionResult)
          : await context.completion(paramsFor(request), onToken);
      } finally {
        done();
        inFlight = null;
      }

      // El contenido ya viene filtrado de razonamiento cuando hay parseo.
      const finalText = visibleContent(result.content || result.text || '', false);
      // Red de seguridad: si el parseo parcial falló en todos los tokens, la
      // UI se habría quedado vacía. El resultado final sí trae el texto.
      if (finalText.length > sent.length) {
        onDelta({content: finalText.slice(sent.length)});
        sent = finalText;
      }

      const {timings} = result;
      const out: ChatResult = {
        content: finalText,
        reasoning: result.reasoning_content ?? '',
        toolCalls: toToolCalls(result),
        interrupted: result.interrupted === true,
        stopReason: naturalStopReason(result),
        contextTokens: result.tokens_evaluated ?? 0,
        timing: {
          tokensPerSecond: timings?.predicted_per_second ?? 0,
          msPerToken: timings?.predicted_per_token_ms ?? 0,
          // El usuario también esperó la lectura anticipada que faltaba.
          promptMs: waited + (timings?.prompt_ms ?? 0),
          tokensPredicted: result.tokens_predicted ?? 0,
          promptTokens: timings?.prompt_n,
          promptPerSecond: timings?.prompt_per_second,
        },
      };
      return out;
    },

    // llama.rn RESUELVE la completion con `interrupted: true`, no la rechaza.
    // Su stopCompletion dice devolver una promesa, pero en 0.12.5 la función
    // JSI devuelve undefined: el `.catch` de quien llama lanzaba un
    // TypeError dentro del callback de tokens y cerraba la app justo al
    // pedir una búsqueda. Envuelto, siempre es una promesa.
    stop: async () => {
      stopped = true;
      if (stopWaiting) {
        stopWaiting();
        return;
      }
      await context.stopCompletion();
    },

    whenIdle: () => inFlight ?? Promise.resolve(),

    release: async () => {
      cancelOpened();
      if (preparing) {
        await context.stopCompletion();
        await preparing;
      }
      await context.release();
    },
  };
}

/**
 * Mapea un .gguf y devuelve el motor listo para generar.
 *
 * Si el contexto primario no cabe en RAM se reintenta con el de reserva, más
 * pequeño y sin GPU, antes de rendirse. Cualquier otro fallo se propaga tal
 * cual.
 *
 * Con `safe` se va directo a la reserva: es para un archivo cuya carga
 * anterior cerró la app sin dejar error, donde el primario no tiene segunda
 * oportunidad.
 *
 * `modelBytes` y `availBytes` (tamaño del archivo y memoria libre del
 * sistema) deciden si se reordenan los pesos; sin ellos se carga en el modo
 * que menos ocupa.
 */
export async function loadLocalEngine(
  path: string,
  options: {
    lowMemory: boolean;
    contextTokens: number | null;
    safe?: boolean;
    modelBytes?: number | null;
    availBytes?: number | null;
    /** Los expertos incluidos en `modelBytes`, si es un MoE. */
    experts?: ExpertBytes | null;
    /** Lector de imágenes asociado, si hay. */
    mmprojPath?: string | null;
  },
  onProgress: (percent: number) => void,
): Promise<LocalEngine> {
  const mmprojPath = options.mmprojPath ?? null;
  const modelBytes = options.modelBytes ?? null;
  const availBytes = options.availBytes ?? null;
  const {plan, primary, fallback} = getInitParams(
    options.lowMemory,
    options.contextTokens,
    {modelBytes, availBytes, experts: options.experts},
  );
  /** Memoria de la carga que quedó, sea la primaria o la de reserva. */
  const memoryOf = ({fits, needBytes, fromStorage, repack}: LoadPlan): LocalMemory => ({
    fits,
    needBytes,
    fromStorage,
    availBytes,
    releasableBytes: estimateReleasableBytes(modelBytes, repack),
  });
  const reserveMemory = () =>
    memoryOf(
      planLean({modelBytes, availBytes, experts: options.experts, nCtx: fallback.n_ctx}),
    );
  let context: LlamaContext;
  let effectiveCtx = primary.n_ctx;
  let memory = memoryOf(plan);
  if (options.safe) {
    context = await initLlama({model: path, ...fallback}, progress =>
      onProgress(Math.round(progress)),
    );
    effectiveCtx = fallback.n_ctx;
    return finishLoad(context, path, effectiveCtx, reserveMemory(), mmprojPath);
  }
  try {
    context = await initLlama({model: path, ...primary}, progress =>
      onProgress(Math.round(progress)),
    );
  } catch (initError: any) {
    const msg = initError?.message?.toLowerCase() || '';
    const isOom =
      msg.includes('memory') ||
      msg.includes('alloc') ||
      msg.includes('mmap') ||
      msg.includes('oom');

    if (!isOom) {
      throw initError;
    }
    try {
      context = await initLlama({model: path, ...fallback}, progress =>
        onProgress(Math.round(progress)),
      );
      effectiveCtx = fallback.n_ctx;
      memory = reserveMemory();
    } catch (retryError: any) {
      throw new Error(
        tr('motor.sin_ram_suficiente_para_este', {detalle: retryError?.message || retryError}),
      );
    }
  }

  return finishLoad(context, path, effectiveCtx, memory, mmprojPath);
}

async function finishLoad(
  context: LlamaContext,
  path: string,
  effectiveCtx: number,
  memory: LocalMemory,
  mmprojPath: string | null,
): Promise<LocalEngine> {
  // Sonda de plantilla: se formatea un mensaje de prueba con jinja. Si el
  // .gguf no trae plantilla o no valida, este modelo usa la ruta heredada.
  let jinjaOk = false;
  try {
    jinjaOk = context.isJinjaSupported?.() !== false;
    if (jinjaOk) {
      await context.getFormattedChat([{role: 'user', content: 'ping'}], null, {
        jinja: true,
      });
    }
  } catch {
    jinjaOk = false;
  }

  // Después del modelo: si el lector falla, el modelo sigue para texto.
  const vision = mmprojPath
    ? await initVision(context, mmprojPath)
    : {ok: false, error: null};
  return createLocalEngine(context, path, jinjaOk, effectiveCtx, memory, vision);
}

/** El motor de llama.rn, si es el que está cargado: el único que usa mmproj. */
export function ggufEngineOf(engine: ChatEngine | null): LocalEngine | null {
  return engine && 'runtime' in engine && engine.runtime === 'llama'
    ? (engine as LocalEngine)
    : null;
}
