import {useState, useRef, useEffect, useCallback} from 'react';
import {AppState, Platform} from 'react-native';
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import DeviceInfo from 'react-native-device-info';
import type {
  ChatDelta,
  ChatEngine,
  ChatMessage,
  ChatRequest,
  ChatResult,
  StopReason,
} from '../lib/chat/types';
import {CommandInterceptor} from '../lib/CommandInterceptor';
import {readAvailableMemory, readMemoryInfo} from '../lib/deviceMemory';
import {
  AUTO_CTX_MIN,
  loadLocalEngine,
  type LocalEngine,
} from '../lib/engines/local';
import {
  isGpuOnlyModel,
  isLiteRtModel,
  LITERT_AUTO_CTX,
  LITERT_AUTO_CTX_LOW,
  LITERT_EXTENSION,
  loadLiteRtEngine,
  type LiteRtEngine,
} from '../lib/engines/litert';
import {
  estimateLiteRtGpuNeedBytes,
  planLiteRtLoad,
  planLoad,
  strainsGpu,
  usableTotalBytes,
} from '../lib/engines/loadPlan';
import {createRemoteEngine} from '../lib/engines/remote';
import {ProviderError, type ContextLimit} from '../lib/openai/errors';
import {displayModelId, resolveProviderConfig} from '../lib/providers';
import {
  ejecutarBusqueda,
  searchFailure,
  PAGE_CHARS_FAST,
  PAGE_CHARS_SLOW,
  SNIPPET_CHARS_FAST,
  SNIPPET_CHARS_SLOW,
  type SearchSource,
} from '../lib/WebSearchService';
import {freshQuery, needsFreshData} from '../lib/freshness';
import {fillPromptVars} from '../lib/promptVars';
import {readGgufInfo} from '../lib/ggufInfo';
import {isMemoryDeath, readLastExit} from '../lib/exitReason';
import {
  holdCpu,
  releaseCpu,
  startKeepAlive,
  stopKeepAlive,
  updateKeepAlive,
} from '../lib/keepAlive';
import {
  deleteSession,
  clearActiveModel,
  beginModelLoad,
  clearModelRef,
  endModelLoad,
  loadPendingLoad,
  forgetGpuFailed,
  loadMmprojMap,
  saveMmproj,
  clearGpuFailed,
  hasGpuFailed,
  loadBackendChoice,
  markGpuFailed,
  saveBackendChoice,
  currentSessionId,
  loadActiveModel,
  loadCatalog,
  loadChatState,
  loadIndex,
  loadProvider,
  openSession,
  loadModelRef,
  loadSettings,
  saveActiveModel,
  saveChatState,
  startNewSession,
  saveModelRef,
  saveSettings,
  type ActiveModel,
  type Settings,
  type ChatIndex,
  type ProviderTag,
  type SessionOrigin,
  type StoredBlock,
  type StoredMessage,
} from '../lib/storage';

/* ─── Types ─── */

export type ModelStatus =
  | 'idle'
  | 'picking'
  | 'loading'
  | 'ready'
  | 'generating'
  | 'error';

export interface InstalledModel {
  /** Nombre original, para mostrar. */
  name: string;
  /** Nombre real en disco, con discriminante. Es lo que espera deleteModel. */
  fileName: string;
  path: string;
  sizeBytes: number;
  /** Si este modelo es el que está mapeado ahora mismo en memoria. */
  isLoaded: boolean;
  /** Quién lo ejecuta: llama.rn (.gguf) o LiteRT-LM (.litertlm). */
  runtime: 'llama' | 'litert';
  /** Ventana de contexto que declara el .gguf, si se pudo leer. */
  contextLength?: number;
  /** Cuantización del .gguf, si se pudo leer. */
  quantization?: string;
  /** Lector de imágenes (mmproj) asociado a este .gguf. */
  mmproj?: {fileName: string; name: string; sizeBytes: number};
}

/** Métricas de la última completion. Nunca son medias de sesión. */
export interface GenerationStats {
  /** Tokens por segundo de generación. */
  tokensPerSecond: number;
  /** Milisegundos por token generado. */
  msPerToken: number;
  /** Latencia del prefill; lo más cercano a time-to-first-token. */
  promptMs: number;
  tokensPredicted: number;
  /** Tokens del prompt leídos en este turno (sin la caché), si se saben. */
  promptTokens?: number;
  /** Velocidad de esa lectura, si se sabe. */
  promptPerSecond?: number;
  /** La generación se cortó antes de terminar: el dato está incompleto. */
  partial: boolean;
  /**
   * Por qué paró. Con n_predict sin tope, 'contextFull' es el límite real y
   * el único que el usuario necesita ver anunciado.
   */
  stopReason: StopReason;
  /**
   * Quién generó. En remoto los tiempos se miden en el cliente, red
   * incluida, y los tokens los cuenta el proveedor.
   */
  origin: 'local' | 'remote';
  /**
   * Si tokensPerSecond y tokensPredicted son cifras de verdad. Un proveedor
   * que no informa de tokens lo deja en false, y la UI se calla antes que
   * inventarlas.
   */
  tokensKnown: boolean;
}

// El motivo del corte es del contrato común: lo reporta cualquier motor.
export type {StopReason};
// La ventana automática la decide el motor local; se reexporta porque Ajustes
// la anuncia y no debe duplicar el criterio.
export {AUTO_CTX, AUTO_CTX_LOW} from '../lib/engines/local';

/** Ocupación de la ventana de contexto del modelo cargado. */
export interface ContextUsage {
  /** Tokens evaluados en la última completion. */
  used: number;
  /** n_ctx con el que se inicializó el contexto, primario o de reserva. */
  total: number;
}

/**
 * Memoria del PROCESO, no del modelo.
 *
 * No existe forma honesta de medir la RAM residente de un .gguf: con
 * use_mmap sus páginas entran en RSS solo al tocarse, y llama.rn 0.12.5 no
 * expone uso de memoria del contexto. Esto es el proceso entero.
 */
export interface ProcessMemory {
  usedBytes: number;
  totalBytes: number;
}

/** Cuánto necesitaría un modelo y cuánto hay libre, en bytes. */
export interface MemoryShortfall {
  needBytes: number;
  availBytes: number;
  /** Cabría si el sistema cerrara las otras apps (ver usableTotalBytes). */
  fitsAfterClosing?: boolean;
}

export interface LoadOptions {
  /**
   * Un .litertlm en CPU (true) o en GPU (false), y la elección queda guardada
   * para ese archivo. Sin ella, vale la guardada; si no hay, GPU.
   */
  cpu?: boolean;
}

/** Un .litertlm que en GPU dejaría al teléfono sin reserva. */
export interface GpuStrain {
  needBytes: number;
  /** Archivo «-gpu»: no hay CPU que ofrecer. */
  gpuOnly: boolean;
}

export interface UseLlamaModel {
  status: ModelStatus;
  modelName: string | null;
  error: string | null;
  loadProgress: number;
  gpuEnabled: boolean;
  /**
   * Por qué el modelo cargado no usa la GPU, si se intentó y falló. Solo
   * LiteRT-LM lo sabe: llama.rn cae a CPU sin decirlo.
   */
  gpuError: string | null;
  /** Motor del modelo local cargado; null sin modelo o con un remoto. */
  localRuntime: 'llama' | 'litert' | null;
  /** El modelo cargado lee imágenes (un .litertlm con visión, como Gemma 4). */
  acceptsImages: boolean;
  /**
   * El modelo cargado entró en modo reducido (contexto de reserva, sin GPU)
   * porque su carga anterior cerró la app.
   */
  reducedLoad: boolean;
  /**
   * El modelo cargado probablemente no cabe en la memoria libre: puede ir
   * muy lento o cerrarse. null si cabe o si no se pudo medir.
   */
  memoryWarning: MemoryShortfall | null;
  /**
   * Android cerró la app por falta de memoria mientras este modelo trabajaba,
   * y por eso el arranque no lo recargó solo: hacerlo con las mismas apps
   * abiertas volvería a ahogar el teléfono. Se borra al cargar cualquier
   * modelo.
   */
  memoryExit: {name: string; path: string; sizeBytes: number} | null;
  /**
   * El último modelo es un .litertlm grande sin CPU ni GPU elegidas, y el
   * arranque no lo cargó solo: en GPU deja al teléfono sin reserva (ver
   * strainsGpu). Elige el usuario. Se borra al cargar cualquier modelo.
   */
  gpuChoice:
    | ({name: string; path: string; sizeBytes: number} & GpuStrain)
    | null;
  lowMemory: boolean;

  /**
   * Si un modelo de ese tamaño probablemente no cabe en la memoria libre de
   * ahora (contando lo que soltaría el modelo cargado). null si cabe o si no
   * se pudo medir. Para avisar antes de cargar. La ruta dice el formato: un
   * .litertlm no ocupa lo mismo que un .gguf del mismo tamaño.
   */
  checkModelFit: (
    sizeBytes: number,
    path?: string,
  ) => Promise<MemoryShortfall | null>;
  /**
   * Si este .litertlm en GPU dejaría al teléfono sin reserva aunque quepa
   * (ver strainsGpu). null para un .gguf, uno chico o si no se pudo medir.
   */
  checkGpuStrain: (sizeBytes: number, path: string) => Promise<GpuStrain | null>;

  pickAndLoadModel: () => Promise<void>;
  sendMessage: (
    text: string,
    onToken: (token: string) => void,
    onSearchCommand?: (query: string) => void,
    /** Razonamiento acumulado, si el modelo lo emite y hay parseo de chat. */
    onReasoning?: (accumulated: string) => void,
    /** Imágenes adjuntas (rutas); solo con `acceptsImages`. */
    images?: string[],
  ) => Promise<string>;
  stopGeneration: () => Promise<void>;
  /**
   * Una consulta suelta al modelo cargado, fuera de la conversación: no lee
   * ni toca su historial. La usa el ajedrez. Ocupa el motor como un turno
   * (no se puede chatear a la vez) y lanza si no hay modelo o está ocupado.
   */
  completeAside: (request: ChatRequest) => Promise<ChatResult>;
  releaseModel: () => Promise<void>;

  /** Métricas de la última completion, o null si aún no hubo ninguna. */
  lastStats: GenerationStats | null;
  /**
   * Las métricas del turno que acaba de resolver sendMessage, leídas en el
   * momento: el estado de React aún no se actualizó cuando la promesa
   * resuelve, y cada respuesta guarda las suyas.
   */
  turnStats: () => GenerationStats | null;
  /**
   * Los resultados de búsqueda con dirección que el modelo tuvo delante en
   * el turno que acaba de resolver sendMessage, o null si no buscó.
   */
  turnSources: () => SearchSource[] | null;
  /** Ocupación del contexto, o null si no hay modelo cargado. */
  contextUsage: ContextUsage | null;
  /** Uso de memoria del proceso, no del modelo. */
  processMemory: ProcessMemory | null;
  refreshProcessMemory: () => Promise<void>;

  /**
   * Modelos instalados en DocumentDir/models. Lee del disco en cada llamada:
   * `isLoaded` es estado vivo y no debe cachearse. Vuelve a llamarla cuando
   * cambie modelsVersion.
   */
  listModels: () => Promise<InstalledModel[]>;
  /** Cambia al cargar, liberar o borrar un modelo. Señal para recomputar. */
  modelsVersion: number;
  /**
   * Borrado explícito por nombre de archivo en disco (InstalledModel.fileName).
   * Nunca ocurre como efecto secundario de cargar otro modelo.
   */
  deleteModel: (fileName: string) => Promise<void>;
  /**
   * Elige un mmproj y lo asocia a este .gguf. Si el modelo está cargado, el
   * lector entra sin recargarlo. Lanza si el archivo no es un mmproj.
   * Devuelve false si se canceló.
   */
  attachMmproj: (model: InstalledModel) => Promise<boolean>;
  /** Suelta el mmproj de este .gguf y lo borra si ningún otro lo usa. */
  detachMmproj: (model: InstalledModel) => Promise<void>;
  /** Por qué no cargó el lector de imágenes del modelo, si falló. */
  visionError: string | null;
  loadModelByPath: (
    path: string,
    name: string,
    options?: LoadOptions,
  ) => Promise<void>;

  /** Ajustes vivos: temperatura, ventana de contexto y system prompt. */
  settings: Settings;
  /**
   * Escribe y persiste. La temperatura y el prompt entran en la siguiente
   * generación; la ventana de contexto, en la siguiente carga de modelo.
   */
  updateSettings: (patch: Partial<Settings>) => void;

  /**
   * Si el modelo cargado acepta su propia plantilla jinja. Con false se usa
   * la ruta heredada: sin razonamiento separado y con las stop words a mano.
   */
  usingJinja: boolean;
  /** Turnos que la ventana deslizante ha descartado en esta sesión. */
  droppedTurns: number;
  /**
   * Veces que una generación se cortó por soltar el modelo al pasar a segundo
   * plano. Solo ocurre con `keepAlive` desactivado, y la UI lo anuncia: la
   * alternativa era que la respuesta se parase sin explicación.
   */
  stoppedInBackground: number;
  /**
   * Archiva la conversación abierta y empieza otra en blanco. No toca el
   * modelo cargado, y no borra nada: la anterior queda en el historial.
   */
  newConversation: () => void;
  /** Abre una del historial. Deja su transcript en `currentBlocks()`. */
  openConversation: (id: string) => void;
  /** Borra una del historial. Si es la abierta, deja una en blanco. */
  deleteConversation: (id: string) => void;
  /** Índice del historial: metadatos y cuenta de descartes por tope. */
  listConversations: () => ChatIndex;
  /** Transcript de la conversación que se acaba de abrir o empezar. */
  currentBlocks: () => StoredBlock[];
  /** Cambia al abrir, empezar o borrar una conversación. */
  conversationVersion: number;
  /** Id de la conversación abierta, para marcarla en el historial. */
  currentConversationId: string;
  /** Si hay algo que archivar antes de cambiar de modelo o empezar de cero. */
  hasConversation: () => boolean;

  /** Transcript restaurado del almacén, para el primer render de la UI. */
  initialBlocks: StoredBlock[];
  /** Escribe blocks + messages juntos en una sola clave. */
  persistChat: (blocks: StoredBlock[]) => void;
  /**
   * Guarda el turno a medio hacer: los bloques ya cerrados más lo que el
   * modelo lleva escrito, marcado como incompleto. Se autolimita a una
   * escritura cada PARTIAL_SAVE_MS; `force` se la salta, para los dos
   * instantes que importan —el envío y el paso a segundo plano—, que es
   * justo cuando el sistema mata el proceso.
   */
  persistPartial: (
    blocks: StoredBlock[],
    text: string,
    reasoning: string,
    force?: boolean,
  ) => void;

  isInputBlocked: boolean;

  /** Modelo activo, local o remoto; null si no hay ninguno. */
  activeModel: ActiveModel | null;
  /** Proveedor del modelo activo si es remoto, con su nombre de ahora. */
  activeProvider: ProviderTag | null;
  /**
   * Algún turno de la conversación abierta salió del dispositivo. Decide si
   * pasar a un modelo remoto necesita preguntar antes.
   */
  conversationLeftDevice: boolean;
  /**
   * Activa un modelo remoto. Suelta antes el .gguf, si había uno: con un
   * remoto activo no hay contexto de llama.rn, ni servicio en primer plano,
   * ni wake lock.
   */
  selectRemoteModel: (providerId: string, modelId: string) => Promise<void>;
}

/* ─── Constants ─── */

/** Cada cuánto el registro anota la memoria libre mientras genera. */
const TURN_MEMORY_LOG_MS = 10_000;

/**
 * El de fábrica. Se escribió para modelos de 1 a 8B y se midió en el PC con
 * los del teléfono (Gemma 4 E2B con LiteRT-LM, Qwen3.5-4B, Gemma 4 E4B), con
 * el mismo flujo que la app: 15 casos, tres repeticiones cada uno.
 *
 * - Dice primero que SÍ puede buscar: sin eso, el modelo cae en el "no tengo
 *   acceso a internet" de su entrenamiento.
 * - Dice cuándo buscar con palabras gatillo ("último", "hoy"), y cuándo no:
 *   el prompt anterior hacía que Gemma E2B buscara la capital de Australia.
 * - En español: el mismo prompt en inglés hacía que Qwen buscara 8 veces de
 *   18 en vez de 14, y que Gemma copiara la etiqueta de los resultados.
 * - "No uses LaTeX" no bastaba; nombrar el `$` y el `\text` sí, en Qwen y
 *   Gemma E2B. Gemma E4B escribe LaTeX igual con cualquier prompt.
 *
 * Es corto a propósito: 157 tokens. Con los .gguf todo corre en CPU, y en el
 * POCO F6 el prompt se lee a unos 11 tok/s (Gemma E4B Q3_K_M): la versión
 * anterior, de 301 tokens y con las mismas reglas en viñetas, sumaba unos 13
 * s a la primera respuesta de cada conversación. Rindió igual en lo medido
 * (Gemma E2B: 18/18 busca cuando debe, 18/18 no busca de más, 9/9 usa los
 * resultados). "Lo que sabes puede estar desactualizado" y la regla del
 * LaTeX no se pueden quitar: sin ellas Qwen dejó de buscar la última
 * versión de Android y Gemma E4B volvió al LaTeX.
 *
 * `{fecha}` lo rellena la app en cada mensaje (ver promptVars).
 */
const SYSTEM_PROMPT = [
  'Eres LocalMind, un asistente en el teléfono del usuario. Hoy es {fecha}.',
  '',
  'Puedes buscar en internet; nunca digas que no puedes. Busca si el usuario lo pide o si la respuesta depende de datos actuales: noticias, precios, clima, resultados, o preguntas con "hoy", "último" o "actual". Lo que sabes puede estar desactualizado. No busques para conversar, escribir, calcular ni explicar temas generales.',
  'Para buscar, escribe solo: [BUSCAR:consulta corta]',
  'Los resultados llegan en un mensaje aparte; con ellos responde la pregunta original.',
  '',
  'Si no sabes algo o no estás seguro, dilo. No inventes datos, cifras, nombres, fechas ni citas. Con resultados de búsqueda, responde con lo que dicen.',
  '',
  'Responde en el idioma del usuario, claro y directo, con markdown simple. La pantalla no muestra LaTeX: nunca uses $ ni \\text. Escribe fórmulas con caracteres normales, como CO₂, H₂O o x².',
].join('\n');

/**
 * Valores de fábrica. El contexto en null es "automático": lo decide la RAM
 * del dispositivo en el motor local, como hasta ahora.
 */
export const DEFAULT_SETTINGS: Settings = {
  temperature: 0.7,
  contextTokens: null,
  systemPrompt: SYSTEM_PROMPT,
  // Apagado por defecto: en un teléfono el razonamiento se come la ventana y
  // el usuario espera por texto que no va a leer.
  enableThinking: false,
  // Activado: el caso normal es dejar la app un momento y volver, y perder el
  // contexto nativo cuesta una recarga entera del .gguf.
  keepAlive: true,
};

/**
 * Por debajo de esto el equipo es de poca RAM: ventana automática más chica y
 * menos turnos en la ventana deslizante.
 *
 * Era 8 GiB, y un teléfono que se vende como de 8 GB no llega: el kernel se
 * queda con una parte y el POCO F6 informa 7,12 GiB. Todos los de 8 GB caían
 * del lado de poca RAM (4096 en llama.rn, 2048 en LiteRT, dos turnos de
 * historial). Con 6 GiB, uno de 8 GB cuenta como normal y uno de 6 GB, que
 * informa unos 5,5, sigue siendo de poca RAM.
 */
export const RAM_THRESHOLD = 6 * 1024 * 1024 * 1024;

/**
 * Pares de turnos que viajan a un modelo remoto. Su ventana no depende de la
 * RAM del teléfono, pero el historial entero se paga en cada petición.
 */
export const REMOTE_MAX_INTERACTIONS = 32;

/**
 * Tras una ventana excedida se apunta a esta fracción de lo que el proveedor
 * dice que cabe: se mide en caracteres, sin el tokenizador del modelo, y el
 * margen absorbe el error de esa aproximación.
 */
const FIT_MARGIN = 0.85;
/** Sin cifras del proveedor, se recorta a la mitad. */
const FIT_BLIND = 0.5;

/** Lo que dice la notificación permanente en cada estado. */
const aliveText = (name: string | null) => `${name ?? 'modelo'} en memoria`;
const loadingText = (name: string) => `cargando ${name}`;
const ALIVE_GENERATING = 'generando respuesta';

/**
 * Cadencia mínima entre escrituras del turno a medio hacer.
 *
 * MMKV escribe síncrono en el hilo de JS: guardar por token convertiría cada
 * token en una copia del transcript entero. Dos segundos pierden, como mucho,
 * dos segundos de respuesta, mucho menos de lo que cuesta regenerarla.
 */
const PARTIAL_SAVE_MS = 2000;

/**
 * Ids fijos de los bloques a medias. Fijos a propósito: cada escritura
 * sustituye a la anterior en vez de acumular un bloque por volcado.
 */
const PARTIAL_TEXT_ID = 'partial-text';
const PARTIAL_REASONING_ID = 'partial-reasoning';

const SEARCH_FEEDBACK = '\n> [Buscando información web...]\n';

/**
 * La búsqueda es lo único del turno que ocurre fuera del contexto nativo, y
 * dura lo que dure la red. Si el modelo se libera o se borra mientras tanto,
 * no hay a quién pedirle la continuación: el turno se cierra diciéndolo.
 */
/** El modelo pidió otra búsqueda y no escribió nada más. */
const SEARCH_AGAIN_FEEDBACK =
  '\n> [El modelo pidió otra búsqueda: se hace una por turno.]\n';

const RELEASED_FEEDBACK =
  '\n> [Modelo liberado durante la búsqueda. La respuesta queda a medias.]\n';

const FAILED_FEEDBACK_LEAD = '\n> [La búsqueda falló: ';

/**
 * Lo que ve el usuario si la búsqueda falló, dicho por la app y no por el
 * modelo, que puede callarlo o contestar de memoria como si fuera de hoy.
 */
function failedFeedback(searchResult: string): string {
  const reason = searchFailure(searchResult);
  return reason
    ? `${FAILED_FEEDBACK_LEAD}${reason}. La respuesta no trae datos de internet.]\n`
    : '';
}

/**
 * Los avisos los escribe la app, no el modelo: no son tokens. Tras el de la
 * búsqueda el modelo aún tiene que leer los resultados, y contar desde el
 * aviso mezclaba la búsqueda y la lectura en la velocidad de escritura (con
 * Gemma E4B, 4,5 tok/s en pantalla para 11,8 reales).
 */
export function isSearchNotice(token: string): boolean {
  return (
    token === SEARCH_FEEDBACK ||
    token === SEARCH_AGAIN_FEEDBACK ||
    token === RELEASED_FEEDBACK ||
    token.startsWith(FAILED_FEEDBACK_LEAD)
  );
}

/**
 * Traduce el resultado de un motor a las métricas que ve la UI. `partial`
 * viene de si la generación se cortó, y 'stopped' de si fue el usuario quien
 * la cortó: el motor sabe que lo interrumpieron, pero no quién.
 */
function toStats(
  result: ChatResult,
  origin: 'local' | 'remote',
  partial: boolean,
  stoppedByUser = false,
): GenerationStats {
  return {
    ...result.timing,
    partial,
    stopReason: stoppedByUser ? 'stopped' : result.stopReason,
    origin,
    tokensKnown: origin === 'local' || result.usage !== undefined,
  };
}

/** Largo de un mensaje, en la única unidad que hay sin tokenizador. */
function sizeOf(message: ChatMessage): number {
  const calls =
    message.role === 'assistant' && message.tool_calls
      ? JSON.stringify(message.tool_calls).length
      : 0;
  return (message.content ?? '').length + calls;
}

/**
 * Recorta los mensajes más antiguos para que la conversación quepa en la
 * ventana que dice el proveedor. Nunca toca el system prompt ni el último
 * mensaje, que es lo que se está preguntando, y no deja una respuesta
 * huérfana al principio: lo primero que queda es del usuario.
 */
function shrinkToFit(
  messages: ChatMessage[],
  limit: ContextLimit | undefined,
): {messages: ChatMessage[]; dropped: number} {
  const [system, ...rest] = messages;
  if (rest.length <= 1) {
    return {messages, dropped: 0};
  }
  const ratio =
    limit?.max && limit.requested && limit.requested > limit.max
      ? (limit.max / limit.requested) * FIT_MARGIN
      : FIT_BLIND;
  let current = messages.reduce((n, m) => n + sizeOf(m), 0);
  const target = current * ratio;
  let kept = rest;
  while (kept.length > 1 && current > target) {
    current -= sizeOf(kept[0]);
    kept = kept.slice(1);
  }
  while (kept.length > 1 && kept[0].role !== 'user') {
    kept = kept.slice(1);
  }
  return {messages: [system, ...kept], dropped: rest.length - kept.length};
}

/** El motor de un modelo remoto. La clave se pide en cada completion. */
function makeRemoteEngine(providerId: string, model: string): ChatEngine {
  return createRemoteEngine({
    providerId,
    model,
    resolveConfig: () => resolveProviderConfig(providerId),
  });
}

/** Ventana del modelo según la última lista del proveedor; 0 si no se sabe. */
function catalogContextOf(providerId: string, modelId: string): number {
  return (
    loadCatalog(providerId)?.models.find(m => m.id === modelId)
      ?.contextLength ?? 0
  );
}

/** Etiqueta de proveedor para el historial, con su nombre de ahora. */
function providerTagOf(active: ActiveModel | null): ProviderTag | null {
  if (active?.kind !== 'remote') {
    return null;
  }
  const provider = loadProvider(active.providerId);
  return provider ? {id: provider.id, name: provider.name} : null;
}

/** Si la conversación con ese id ya salió del dispositivo, según el índice. */
function leftDeviceOf(sessionId: string): boolean {
  return (
    loadIndex().sessions.find(m => m.id === sessionId)?.leftDevice === true
  );
}

/** Max interaction pairs to retain in the sliding window. */
function getMaxInteractions(isLowMemory: boolean): number {
  return isLowMemory ? 2 : 8;
}

/* ─── Almacenamiento de modelos ─── */

const {fs} = ReactNativeBlobUtil;

/** Tamaño del .gguf en bytes, o null si no se pudo leer. */
async function fileSizeOf(path: string): Promise<number | null> {
  try {
    const size = Number((await fs.stat(path)).size);
    return size > 0 ? size : null;
  } catch {
    return null;
  }
}

/**
 * Los .gguf viven en almacenamiento propio, no en caché: el sistema puede
 * vaciar CacheDir en cualquier momento y la ruta persistida quedaría muerta.
 * Este directorio está excluido del backup y de la transferencia entre
 * dispositivos (ver res/xml/backup_rules.xml y data_extraction_rules.xml).
 */
const MODELS_DIR = `${fs.dirs.DocumentDir}/models`;
/** Lectores de imágenes (mmproj): aparte, para que no salgan como modelos. */
const MMPROJ_DIR = `${fs.dirs.DocumentDir}/mmproj`;

/** Un mmproj importado como si fuera un modelo: no se carga solo. */
function looksLikeMmproj(fileName: string): boolean {
  return /(^|[^a-z])mmproj/i.test(fileName);
}

/** Ruta del mmproj de un modelo, si tiene uno y sigue en disco. */
async function mmprojPathFor(modelPath: string): Promise<string | null> {
  const modelFile = modelPath.split('/').pop() ?? modelPath;
  const mmproj = loadMmprojMap()[modelFile];
  if (!mmproj) {
    return null;
  }
  const path = `${MMPROJ_DIR}/${mmproj}`;
  return (await fs.exists(path)) ? path : null;
}

/** El motor de llama.rn, si es el cargado: el único que usa mmproj. */
function llamaEngineOf(engine: ChatEngine | null): LocalEngine | null {
  return engine && 'runtime' in engine && engine.runtime === 'llama'
    ? (engine as LocalEngine)
    : null;
}

/** Borra el mmproj si ningún modelo lo usa ya. */
async function deleteMmprojIfUnused(mmprojFile: string): Promise<void> {
  if (Object.values(loadMmprojMap()).includes(mmprojFile)) {
    return;
  }
  await fs.unlink(`${MMPROJ_DIR}/${mmprojFile}`).catch(() => {});
}

/** Directorio de la implementación anterior, que sí vivía en caché. */
const LEGACY_MODEL_CACHE_DIR = `${fs.dirs.CacheDir}/llm_models`;

/** FNV-1a de 32 bits. Barato y suficiente para discriminar nombres. */
function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    /* eslint-disable no-bitwise -- FNV-1a se define sobre operaciones de bits */
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
    /* eslint-enable no-bitwise */
  }
  return h.toString(36);
}

/**
 * Nombre determinista en disco, derivado del original más un discriminante.
 *
 * Dos .gguf distintos pueden llamarse igual ("model.gguf" es habitual), así
 * que el nombre a secas se pisaría. El discriminante es el tamaño en base36
 * —gratis, lo da el picker— y cae al hash de la URI de origen cuando el
 * picker no informa del tamaño. No se hashea el contenido: son varios GB.
 *
 * "qwen2.5-3b.gguf" + 4123456789 bytes → "qwen2.5-3b.1uzjq1d.gguf"
 */
export function modelFileName(
  originalName: string,
  sizeBytes: number | null,
  sourceUri: string,
): string {
  const safe = originalName.replace(/[^A-Za-z0-9._-]/g, '_');
  const ext = isLiteRtModel(safe) ? LITERT_EXTENSION : '.gguf';
  const base = safe.toLowerCase().endsWith(ext)
    ? safe.slice(0, -ext.length)
    : safe;
  const discriminator =
    sizeBytes != null && sizeBytes > 0
      ? sizeBytes.toString(36)
      : shortHash(sourceUri);
  return `${base}.${discriminator}${ext}`;
}

/** Deshace modelFileName para mostrar el nombre original al usuario. */
export function displayNameFromFileName(fileName: string): string {
  const match = fileName.match(/^(.*)\.[a-z0-9]+\.(gguf|litertlm)$/i);
  return match ? `${match[1]}.${match[2]}` : fileName;
}

/**
 * Limpieza única al arrancar: la versión anterior copiaba cada .gguf a
 * CacheDir, tanto por su cuenta como vía `copyTo: 'cachesDirectory'` del
 * document picker, que deja el archivo en un subdirectorio aleatorio.
 * Esas copias pueden ocupar varios GB y ya nadie las referencia.
 */
async function purgeLegacyModelCache(): Promise<void> {
  try {
    if (await fs.exists(LEGACY_MODEL_CACHE_DIR)) {
      const files = await fs.ls(LEGACY_MODEL_CACHE_DIR);
      for (const file of files) {
        await fs.unlink(`${LEGACY_MODEL_CACHE_DIR}/${file}`).catch(() => {});
      }
      await fs.unlink(LEGACY_MODEL_CACHE_DIR).catch(() => {});
    }
  } catch {
    // No existe o no es accesible.
  }

  // Copias sueltas del picker: CacheDir/<uuid>/<algo>.gguf
  try {
    const entries = await fs.ls(fs.dirs.CacheDir);
    for (const entry of entries) {
      const entryPath = `${fs.dirs.CacheDir}/${entry}`;
      if (entry.toLowerCase().endsWith('.gguf')) {
        await fs.unlink(entryPath).catch(() => {});
        continue;
      }
      try {
        const nested = await fs.ls(entryPath);
        for (const file of nested) {
          if (file.toLowerCase().endsWith('.gguf')) {
            await fs.unlink(`${entryPath}/${file}`).catch(() => {});
          }
        }
      } catch {
        // No es un directorio legible.
      }
    }
  } catch {
    // CacheDir inaccesible.
  }
}

/**
 * Copia el .gguf elegido a MODELS_DIR una sola vez, con nombre determinista.
 *
 * El picker se usa SIN `copyTo`, que duplicaba el archivo entero en caché
 * antes de que llegásemos a copiarlo otra vez. Si ya existe una copia del
 * mismo tamaño se reutiliza y no se copia nada.
 */
async function ensureModelCopy(
  uri: string,
  originalName: string,
  sizeBytes: number | null,
): Promise<string> {
  await fs.mkdir(MODELS_DIR).catch(() => {});
  const dest = `${MODELS_DIR}/${modelFileName(originalName, sizeBytes, uri)}`;

  if (await fs.exists(dest)) {
    if (sizeBytes != null) {
      try {
        const stat = await fs.stat(dest);
        if (Number(stat.size) === sizeBytes) {
          return dest; // Ya instalado e íntegro.
        }
      } catch {
        // Sin stat fiable: se rehace la copia.
      }
    }
    await fs.unlink(dest).catch(() => {});
  }

  await fs.cp(uri, dest);
  return dest;
}

/**
 * Sliding window: keep system prompt + last N interactions.
 * Each interaction = 1 user message + 1 assistant message.
 * Drops oldest pairs first.
 */
/**
 * Ventana deslizante. Devuelve también cuántos mensajes se quedaron fuera:
 * el modelo perdía en silencio el código que acababa de escribir, y eso hay
 * que poder decirlo en la UI.
 */
function trimHistory(
  messages: ChatMessage[],
  maxInteractions: number,
): {messages: ChatMessage[]; dropped: number} {
  const systemMsg = messages[0];
  const conversationMsgs = messages.slice(1);
  const maxMessages = maxInteractions * 2;

  if (conversationMsgs.length <= maxMessages) {
    return {messages, dropped: 0};
  }

  const trimmed = conversationMsgs.slice(-maxMessages);
  return {
    messages: [systemMsg, ...trimmed],
    dropped: conversationMsgs.length - trimmed.length,
  };
}

/* ─── Hook ─── */

/** Ver UseLlamaModel.checkGpuStrain. */
async function gpuStrainFor(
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

export function useLlamaModel(): UseLlamaModel {
  // Lectura síncrona del almacén en el primer render, para que la UI pueda
  // pintar el transcript y el nombre del modelo sin un frame en blanco.
  const restoredRef = useRef<ReturnType<typeof loadChatState> | undefined>(
    undefined,
  );
  if (restoredRef.current === undefined) {
    restoredRef.current = loadChatState();
  }
  // Snapshot inmutable del arranque: solo sirve para pintar el primer render
  // y decidir qué levantar. La verdad de qué modelo responde es engineRef; la
  // del modelo persistido, loadActiveModel(). Un remoto cuyo proveedor ya no
  // existe no cuenta: el efecto de arranque suelta la referencia.
  const bootModelRef = useRef<ActiveModel | null | undefined>(undefined);
  if (bootModelRef.current === undefined) {
    const saved = loadActiveModel();
    bootModelRef.current =
      saved?.kind === 'remote' && !loadProvider(saved.providerId)
        ? null
        : saved;
  }
  const boot = bootModelRef.current;

  const [status, setStatus] = useState<ModelStatus>(
    // Un remoto no carga nada: está listo desde el primer render.
    boot?.kind === 'local' ? 'loading' : boot ? 'ready' : 'idle',
  );
  const [modelName, setModelName] = useState<string | null>(
    // El nombre es para enseñar; el id que viaja sale de activeModel.
    boot?.kind === 'local'
      ? boot.name
      : boot
      ? displayModelId(boot.model)
      : null,
  );
  const [activeModel, setActiveModelState] = useState<ActiveModel | null>(boot);
  const activeModelRef = useRef<ActiveModel | null>(boot);
  const setActiveModel = useCallback((next: ActiveModel | null) => {
    activeModelRef.current = next;
    setActiveModelState(next);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);
  const [gpuEnabled, setGpuEnabled] = useState(false);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [localRuntime, setLocalRuntime] = useState<'llama' | 'litert' | null>(
    null,
  );
  const [acceptsImages, setAcceptsImages] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [reducedLoad, setReducedLoad] = useState(false);
  const [memoryExit, setMemoryExit] =
    useState<UseLlamaModel['memoryExit']>(null);
  const [gpuChoice, setGpuChoice] = useState<UseLlamaModel['gpuChoice']>(null);
  const [memoryWarning, setMemoryWarning] = useState<MemoryShortfall | null>(
    null,
  );
  const [lowMemory, setLowMemory] = useState(true); // pessimistic default
  const [lastStats, setLastStats] = useState<GenerationStats | null>(null);
  const turnStatsRef = useRef<GenerationStats | null>(null);
  const turnStats = useCallback(() => turnStatsRef.current, []);
  const turnSourcesRef = useRef<SearchSource[] | null>(null);
  const turnSources = useCallback(() => turnSourcesRef.current, []);
  const keepSources = useCallback((sources: SearchSource[]) => {
    turnSourcesRef.current = sources;
  }, []);
  // El denominador es el n_ctx efectivo de la carga, que puede ser el de
  // reserva si el primario se quedó sin memoria.
  const [contextTotal, setContextTotal] = useState(() =>
    boot?.kind === 'remote' ? catalogContextOf(boot.providerId, boot.model) : 0,
  );
  const [contextUsed, setContextUsed] = useState(0);
  const [processMemory, setProcessMemory] = useState<ProcessMemory | null>(null);
  // Señal para que la UI recompute listModels(); isLoaded no se cachea.
  const [modelsVersion, setModelsVersion] = useState(0);

  // Ajustes: se leen una vez al montar y viven en estado + ref, porque los
  // consumen callbacks que no deben recrearse en cada cambio.
  const [settings, setSettings] = useState<Settings>(() =>
    loadSettings(DEFAULT_SETTINGS),
  );
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  /**
   * Si el contexto vivo acepta la plantilla jinja del propio .gguf. Lo prueba
   * el motor al cargar, no en cada completion: un modelo sin plantilla válida
   * cae a la ruta heredada en vez de dejar de funcionar.
   */
  const [usingJinja, setUsingJinja] = useState(true);
  /** Turnos que la ventana deslizante ha descartado; señal para la UI. */
  const [droppedTurns, setDroppedTurns] = useState(0);
  /** Generaciones cortadas al soltar el modelo en segundo plano. */
  const [stoppedInBackground, setStoppedInBackground] = useState(0);
  /** Señal de cambio de conversación, para que la pantalla repinte. */
  const [conversationVersion, setConversationVersion] = useState(0);
  const [currentConversationId, setCurrentConversationId] = useState(() =>
    currentSessionId(),
  );
  /** La conversación abierta ya salió del dispositivo; no vuelve a false. */
  const [conversationLeftDevice, setConversationLeftDevice] = useState(() =>
    leftDeviceOf(currentSessionId()),
  );
  const leftDeviceRef = useRef(conversationLeftDevice);
  leftDeviceRef.current = conversationLeftDevice;

  /** Motor que responde ahora mismo, o null si no hay modelo activo. */
  const engineRef = useRef<ChatEngine | null>(null);
  if (engineRef.current === null && boot?.kind === 'remote') {
    // Crear el motor remoto no toca la red: se puede hacer en el render.
    engineRef.current = makeRemoteEngine(boot.providerId, boot.model);
  }
  /**
   * Sube con cada cambio de modelo. Una carga de .gguf que termina después de
   * que el usuario eligiera otro modelo se descarta en vez de pisarlo.
   */
  const selectionRef = useRef(0);
  /** Ruta del .gguf que está ahora en memoria; null con un remoto. */
  const currentModelPathRef = useRef<string | null>(
    boot?.kind === 'local' ? boot.path : null,
  );
  const messagesRef = useRef<ChatMessage[] | null>(null);
  if (messagesRef.current === null) {
    messagesRef.current = [
      // El prompt de sistema no se persiste con el chat: se reinyecta aquí
      // desde los ajustes, así editarlo no toca las conversaciones guardadas.
      {role: 'system', content: settingsRef.current.systemPrompt},
      ...((restoredRef.current?.messages ??
        []) as ChatMessage[]),
    ];
  }
  const generatingRef = useRef(false);
  const lowMemoryRef = useRef(true);
  /** El nombre del modelo se guarda con la conversación, para el historial. */
  const modelNameRef = useRef<string | null>(modelName);
  modelNameRef.current = modelName;
  /** Transcript de la conversación recién abierta, para que la UI lo recoja. */
  const blocksRef = useRef<StoredBlock[]>(restoredRef.current?.blocks ?? []);

  /* ── Memoria del proceso ── */

  const refreshProcessMemory = useCallback(async () => {
    try {
      const [usedBytes, totalBytes] = await Promise.all([
        DeviceInfo.getUsedMemory(),
        DeviceInfo.getTotalMemory(),
      ]);
      setProcessMemory({usedBytes, totalBytes});
    } catch {
      // Sin lectura fiable: se deja el valor anterior.
    }
  }, []);

  /** Modelo soltado a propósito al salir, para recargarlo al volver. */
  const autoReleasedRef = useRef<{path: string; name: string} | null>(null);

  /** Detiene la generación en curso y espera a que cierre. Nunca lanza. */
  const settleGeneration = useCallback(async () => {
    if (!generatingRef.current) {
      return;
    }
    // Se toma antes de esperar: lo que hay que ver terminar es la completion
    // de este motor, aunque alguien suelte la referencia entretanto.
    const engine = engineRef.current;
    try {
      await engine?.stop();
    } catch {
      // Ya estaba parada.
    }
    try {
      // Solo la completion nativa en vuelo: liberar el contexto con la
      // generación dentro de llama.cpp es una carrera.
      await engine?.whenIdle();
    } catch {
      // El error del turno lo gestiona quien lo lanzó.
    }
  }, []);

  /* ── Persistencia del chat ── */

  /** Con qué se habló, para el historial: proveedor y si salió del equipo. */
  const originOf = useCallback(() => {
    const engine = engineRef.current;
    const local =
      engine?.kind === 'local' ? (engine as LocalEngine | LiteRtEngine) : null;
    return {
      provider: providerTagOf(activeModelRef.current),
      engine: local
        ? {runtime: local.runtime, backend: local.gpu ? 'gpu' : 'cpu'}
        : null,
      leftDevice: leftDeviceRef.current,
    } satisfies SessionOrigin;
  }, []);

  const persistChat = useCallback(
    (blocks: StoredBlock[]) => {
      blocksRef.current = blocks;
      saveChatState(
        blocks,
        (messagesRef.current ?? []) as StoredMessage[],
        modelNameRef.current,
        originOf(),
      );
    },
    [originOf],
  );

  const lastPartialRef = useRef(0);
  const persistPartial = useCallback(
    (blocks: StoredBlock[], text: string, reasoning: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastPartialRef.current < PARTIAL_SAVE_MS) {
        return;
      }
      lastPartialRef.current = now;
      blocksRef.current = blocks;

      // Lo escrito hasta ahora va como bloque aparte y NO como mensaje: un
      // turno cortado a mitad de frase no debe volver al contexto del modelo.
      // La pregunta sí está en messagesRef: se apunta al enviarse.
      const live: StoredBlock[] = [...blocks];
      if (reasoning) {
        live.push({
          id: PARTIAL_REASONING_ID,
          kind: 'reasoning',
          text: reasoning,
          partial: true,
        });
      }
      if (text) {
        live.push({id: PARTIAL_TEXT_ID, kind: 'text', text, partial: true});
      }
      saveChatState(
        live,
        (messagesRef.current ?? []) as StoredMessage[],
        modelNameRef.current,
        originOf(),
      );
    },
    [originOf],
  );

  /* ── Carga de un modelo ya instalado ── */

  const loadModelFromPath = useCallback(
    async (path: string, name: string, options: LoadOptions = {}): Promise<void> => {
      const selection = ++selectionRef.current;
      const loadStarted = Date.now();
      setStatus('loading');
      setLoadProgress(0);
      setModelName(name);
      setError(null);
      setMemoryExit(null);
      setGpuChoice(null);
      setActiveModel({
        kind: 'local',
        path,
        name,
        sizeBytes: loadModelRef()?.path === path ? loadModelRef()!.sizeBytes : 0,
      });

      // El servicio entra con la carga, no al terminarla. El pico de memoria
      // está al final de la carga, y sin servicio la app es un proceso más en
      // segundo plano en cuanto se apaga la pantalla o el usuario sale: el
      // lmkd la mataba justo ahí, cerca del 100 %.
      if (settingsRef.current.keepAlive) {
        startKeepAlive(loadingText(name));
      }

      // Si la carga anterior de este archivo cerró la app, esta va directo
      // al modo reducido: el primario no avisa antes de tumbar el proceso.
      const safe = beginModelLoad(path) > 0;
      if (options.cpu !== undefined && isLiteRtModel(path)) {
        // Elegido en el aviso de GPU: las cargas automáticas (el arranque,
        // la vuelta de segundo plano) lo respetan.
        saveBackendChoice(path, options.cpu ? 'cpu' : 'gpu');
      }
      // Lo libre se lee ahora, con el modelo anterior ya soltado: es lo que
      // decide si cabe la copia reordenada de los pesos.
      const [availBytes, fileBytes, mmprojPath] = await Promise.all([
        readAvailableMemory(),
        fileSizeOf(path),
        isLiteRtModel(path) ? Promise.resolve(null) : mmprojPathFor(path),
      ]);
      // El lector se suma al modelo: la estimación de memoria cuenta los dos.
      const mmprojBytes = mmprojPath ? (await fileSizeOf(mmprojPath)) ?? 0 : 0;
      const modelBytes = fileBytes != null ? fileBytes + mmprojBytes : null;
      // CPU elegida por el usuario en el aviso de GPU (ahora o antes).
      const chosenCpu =
        isLiteRtModel(path) &&
        (options.cpu ?? loadBackendChoice(path) === 'cpu');
      let engine: LocalEngine | LiteRtEngine;
      try {
        engine = isLiteRtModel(path)
          ? await loadLiteRtEngine(path, {
              lowMemory: lowMemoryRef.current,
              contextTokens: settingsRef.current.contextTokens,
              safe,
              gpuFailed: chosenCpu || hasGpuFailed(path),
              modelBytes,
              availBytes,
            })
          : await loadLocalEngine(
              path,
              {
                lowMemory: lowMemoryRef.current,
                contextTokens: settingsRef.current.contextTokens,
                safe,
                modelBytes,
                availBytes,
                mmprojPath,
              },
              setLoadProgress,
            );
      } catch (err) {
        // Sin modelo no hay nada que sostener. Si entretanto se eligió otro,
        // el servicio es de esa carga y se queda.
        if (selection === selectionRef.current) {
          stopKeepAlive();
        }
        console.warn(
          `[modelo] falló la carga de ${name}: ${(err as any)?.message ?? err}`,
        );
        throw err;
      } finally {
        // Un error que llegó hasta aquí no cerró la app: la marca sobra.
        endModelLoad();
      }
      if (selection !== selectionRef.current) {
        // Mientras se mapeaba, el usuario eligió otro modelo: este sobra.
        await engine.release().catch(() => {});
        return;
      }
      setUsingJinja(engine.usingJinja);

      engineRef.current = engine;
      currentModelPathRef.current = path;
      // El denominador es el n_ctx efectivo, que puede ser el de reserva.
      setContextTotal(engine.contextTokens);
      setContextUsed(0);
      setGpuEnabled(engine.gpu);
      setLocalRuntime(engine.runtime);
      setAcceptsImages(engine.acceptsImages === true);
      const lostVision = engine.runtime === 'llama' ? engine.visionError : null;
      setVisionError(lostVision);
      if (lostVision) {
        console.warn(`[modelo] el lector de imágenes no cargó: ${lostVision}`);
      }
      if (engine.runtime === 'litert') {
        if (engine.gpuError) {
          // La próxima carga de este archivo va directo a CPU.
          markGpuFailed(path);
        } else if (!engine.gpu) {
          // Ya se cargó en CPU una vez tras el fallo: la próxima prueba la
          // GPU otra vez, por si lo que faltaba era memoria.
          clearGpuFailed(path);
        }
      }
      setGpuError(engine.runtime === 'litert' ? engine.gpuError : null);
      setReducedLoad(safe);
      // Se carga igual: el aviso dice a qué atenerse, no decide por el usuario.
      // Tras elegir CPU en el aviso de GPU, no: la estimación es la de GPU
      // (el 80 % del archivo; E2B en CPU usó el 62 %), E4B en CPU aguantó sin
      // problemas (2026-12-10), y decir «puede cerrarse» justo después de
      // elegir lo estable confunde.
      const {fits, needBytes, availBytes: free} = engine.memory;
      setMemoryWarning(
        !fits && free != null && !(chosenCpu && !engine.gpu)
          ? {needBytes, availBytes: free}
          : null,
      );
      setLoadProgress(100);
      setStatus('ready');
      setModelsVersion(v => v + 1);
      console.info(
        `[modelo] cargado ${name} · ${engine.runtime} · ${engine.gpu ? 'gpu' : 'cpu'} · ` +
          `ctx ${engine.contextTokens} · ${((Date.now() - loadStarted) / 1000).toFixed(1)} s` +
          (free != null ? ` · libre ${Math.round(free / 1024 ** 2)} MB` : '') +
          (safe ? ' · modo reducido' : '') +
          (engine.acceptsImages ? ' · lee imágenes' : ''),
      );
      refreshProcessMemory();
      if (settingsRef.current.keepAlive) {
        startKeepAlive(aliveText(name));
      }
    },
    [refreshProcessMemory, setActiveModel],
  );

  // ── On-boot: RAM, limpieza de copias huérfanas y restauración del modelo ──
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const totalRam = await DeviceInfo.getTotalMemory();
        lowMemoryRef.current = totalRam < RAM_THRESHOLD;
        if (!cancelled) {
          setLowMemory(lowMemoryRef.current);
        }
      } catch {
        // Detection failed — keep pessimistic default.
      }

      await purgeLegacyModelCache();

      const saved = bootModelRef.current;
      if (!saved) {
        // Un remoto de un proveedor borrado no llegó a contar: se suelta.
        if (loadActiveModel()?.kind === 'remote') {
          clearActiveModel();
        }
        return;
      }
      // Con un remoto no hay nada que levantar: ni llama.rn ni servicio.
      if (saved.kind === 'remote' || cancelled) {
        return;
      }

      // La ruta persistida puede haber muerto: modelo borrado, app reinstalada,
      // almacenamiento liberado. Arranque limpio, sin crash.
      let exists = false;
      try {
        exists = await fs.exists(saved.path);
      } catch {
        exists = false;
      }
      if (!exists) {
        clearModelRef();
        if (!cancelled) {
          setModelName(null);
          setActiveModel(null);
          setStatus('idle');
        }
        return;
      }

      // Si ya falló también en modo reducido, no se reintenta solo: cada
      // arranque volvería a cerrar la app. Queda en manos del usuario.
      const pending = loadPendingLoad();
      if (pending && pending.path === saved.path && pending.crashes >= 1) {
        if (!cancelled) {
          setError(
            `${saved.name} cerró la app al cargarse, también en modo reducido. ` +
              'Prueba con un modelo más pequeño o una cuantización menor.',
          );
          setStatus('error');
        }
        return;
      }

      // Si Android cerró la app por memoria mientras trabajaba, recargar solo
      // volvería a ahogar el teléfono con las mismas apps abiertas (el
      // 2026-12-09 lo mató dos veces seguidas y trabó la interfaz del
      // sistema). Se avisa y recarga el usuario, después de cerrar apps.
      const exit = await readLastExit();
      if (isMemoryDeath(exit)) {
        console.info(
          `[memoria] el proceso anterior murió por memoria (motivo ${exit!.reason}, ` +
            `señal ${exit!.status}, importancia ${exit!.importance}): no se recarga solo`,
        );
        let sizeBytes = 0;
        try {
          sizeBytes = Number((await fs.stat(saved.path)).size) || 0;
        } catch {
          // Sin tamaño, el aviso previo a cargar no puede medir: carga igual.
        }
        if (!cancelled) {
          setModelName(null);
          setStatus('idle');
          setMemoryExit({name: saved.name, path: saved.path, sizeBytes});
        }
        return;
      }

      // Un .litertlm grande en GPU dejó al teléfono sin reserva (el
      // 2026-12-10, E4B al abrir la app, sin pasar por el aviso del selector).
      // Si el usuario aún no eligió CPU o GPU para él, elige antes de cargar.
      if (isLiteRtModel(saved.path) && loadBackendChoice(saved.path) === null) {
        let sizeBytes = 0;
        try {
          sizeBytes = Number((await fs.stat(saved.path)).size) || 0;
        } catch {
          // Sin tamaño no se puede medir: carga como siempre.
        }
        const strain = await gpuStrainFor(
          sizeBytes,
          saved.path,
          settingsRef.current.contextTokens,
          lowMemoryRef.current,
        );
        if (strain) {
          if (!cancelled) {
            setModelName(null);
            setStatus('idle');
            setGpuChoice({name: saved.name, path: saved.path, sizeBytes, ...strain});
          }
          return;
        }
      }

      try {
        await loadModelFromPath(saved.path, saved.name);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'No se pudo recargar el último modelo');
          setStatus('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      stopKeepAlive();
      const engine = engineRef.current;
      if (engine) {
        // El archivo del modelo se conserva: el borrado es explícito.
        engine.release().catch(() => {});
      }
    };
  }, [loadModelFromPath, setActiveModel]);

  // ── Segundo plano ──
  //
  // Con `keepAlive` el servicio sostiene el proceso y aquí no hay nada que
  // hacer. Sin él se hace lo mismo que PocketPal: al salir se detiene la
  // generación y se suelta el contexto, y al volver se recarga. Perder el
  // modelo a propósito es mejor que perderlo por sorpresa a media respuesta.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        const pending = autoReleasedRef.current;
        if (!pending) {
          return;
        }
        autoReleasedRef.current = null;
        loadModelFromPath(pending.path, pending.name).catch((err: any) => {
          setError(err?.message || 'No se pudo recargar el modelo');
          setStatus('error');
        });
        return;
      }

      const path = currentModelPathRef.current;
      if (settingsRef.current.keepAlive || !engineRef.current || !path) {
        return;
      }
      const name = modelNameRef.current ?? path;
      const wasGenerating = generatingRef.current;
      // Se apunta antes de soltar: si el sistema nos mata durante el proceso,
      // el arranque en frío recarga igual desde la referencia persistida.
      autoReleasedRef.current = {path, name};

      const releaseForBackground = async () => {
        await settleGeneration();
        const engine = engineRef.current;
        engineRef.current = null;
        try {
          await engine?.release();
        } catch {
          // Ya liberado.
        }
        setContextUsed(0);
        setLoadProgress(0);
        setStatus('idle');
        setModelsVersion(v => v + 1);
        if (wasGenerating) {
          setStoppedInBackground(n => n + 1);
        }
      };
      releaseForBackground();
    });
    return () => sub.remove();
  }, [loadModelFromPath, settleGeneration]);

  // ── Liberar el contexto (el .gguf permanece en disco) ──
  const releaseModel = useCallback(async () => {
    await settleGeneration();
    stopKeepAlive();

    if (engineRef.current) {
      try {
        await engineRef.current.release();
      } catch {
        // Context already released.
      }
      engineRef.current = null;
    }

    // Liberar el modelo no borra la conversación: el transcript y el contexto
    // siguen siendo del usuario y se reaprovechan si vuelve a cargar uno.
    generatingRef.current = false;
    currentModelPathRef.current = null;
    selectionRef.current += 1;
    setContextTotal(0);
    setContextUsed(0);
    clearActiveModel();
    setActiveModel(null);
    setModelsVersion(v => v + 1);
    refreshProcessMemory();
    setModelName(null);
    setGpuEnabled(false);
    setGpuError(null);
    setLocalRuntime(null);
    setAcceptsImages(false);
    setMemoryWarning(null);
    setLoadProgress(0);
    setError(null);
    setStatus('idle');
    autoReleasedRef.current = null;
  }, [refreshProcessMemory, settleGeneration, setActiveModel]);

  // ── ¿Cabe? Para avisar antes de cargar ──
  const checkModelFit = useCallback(
    async (sizeBytes: number, path?: string): Promise<MemoryShortfall | null> => {
      const info = await readMemoryInfo();
      const free = info?.availBytes ?? null;
      if (free == null || !(sizeBytes > 0)) {
        return null;
      }
      // Con la CPU elegida no se avisa: la estimación es la de GPU (ver el
      // aviso tras la carga en loadModelFromPath).
      if (path && isLiteRtModel(path) && loadBackendChoice(path) === 'cpu') {
        return null;
      }
      // El modelo cargado se suelta antes de mapear el nuevo: lo suyo cuenta.
      const current = engineRef.current;
      const released =
        current?.kind === 'local'
          ? (current as LocalEngine | LiteRtEngine).memory.releasableBytes
          : 0;
      const availBytes = free + released;
      // Con la ventana más chica que usaría el automático: si ni así cabe, avisa.
      const nCtx = settingsRef.current.contextTokens ?? AUTO_CTX_MIN;
      const plan =
        path && isLiteRtModel(path)
          ? planLiteRtLoad({modelBytes: sizeBytes, availBytes, nCtx})
          : planLoad({modelBytes: sizeBytes, availBytes, nCtx});
      if (plan.fits) {
        return null;
      }
      const usable = info?.totalBytes ? usableTotalBytes(info.totalBytes) : 0;
      return {
        needBytes: plan.needBytes,
        availBytes,
        fitsAfterClosing: plan.needBytes <= usable,
      };
    },
    [],
  );

  const checkGpuStrain = useCallback(
    async (sizeBytes: number, path: string): Promise<GpuStrain | null> => {
      // Ya elegido: no se pregunta otra vez. Se cambia con la pulsación
      // larga en modelos.
      if (loadBackendChoice(path) !== null) {
        return null;
      }
      return gpuStrainFor(
        sizeBytes,
        path,
        settingsRef.current.contextTokens,
        lowMemoryRef.current,
      );
    },
    [],
  );

  // ── Activar un modelo remoto ──
  const selectRemoteModel = useCallback(
    async (providerId: string, modelId: string) => {
      const selection = ++selectionRef.current;
      const provider = loadProvider(providerId);
      if (!provider) {
        setError('ese proveedor ya no existe');
        setStatus('error');
        return;
      }
      // Lo local se suelta entero: contexto, servicio y wake lock.
      await settleGeneration();
      const previous = engineRef.current;
      engineRef.current = null;
      if (previous?.kind === 'local') {
        stopKeepAlive();
      }
      try {
        await previous?.release();
      } catch {
        // Ya liberado.
      }
      if (selection !== selectionRef.current) {
        return;
      }
      currentModelPathRef.current = null;
      autoReleasedRef.current = null;
      generatingRef.current = false;

      engineRef.current = makeRemoteEngine(providerId, modelId);
      const active: ActiveModel = {kind: 'remote', providerId, model: modelId};
      saveActiveModel(active);
      setActiveModel(active);
      setModelName(displayModelId(modelId));
      setError(null);
      setGpuEnabled(false);
      setGpuError(null);
      setLocalRuntime(null);
      setAcceptsImages(false);
      setLoadProgress(0);
      setLastStats(null);
      setContextTotal(catalogContextOf(providerId, modelId));
      setContextUsed(0);
      setModelsVersion(v => v + 1);
      setStatus('ready');
    },
    [settleGeneration, setActiveModel],
  );

  // ── Cargar un modelo instalado por su ruta ──
  const loadModelByPath = useCallback(
    async (path: string, name: string, options?: LoadOptions) => {
      if (engineRef.current) {
        try {
          await engineRef.current.release();
        } catch {
          // Ya liberado.
        }
        engineRef.current = null;
      }
      try {
        await loadModelFromPath(path, name, options);
        let sizeBytes = 0;
        try {
          sizeBytes = Number((await fs.stat(path)).size) || 0;
        } catch {
          // Sin tamaño fiable; la referencia sirve igual.
        }
        saveModelRef({path, name, sizeBytes});
      } catch (err: any) {
        setError(err?.message || 'Error desconocido al cargar el modelo');
        setStatus('error');
      }
    },
    [loadModelFromPath],
  );

  // ── Elegir e instalar un modelo ──
  const pickAndLoadModel = useCallback(async () => {
    if (status === 'picking' || status === 'loading') {
      return;
    }

    const hadContext = engineRef.current !== null;
    setStatus('picking');
    setError(null);

    try {
      // Sin `copyTo`: el picker duplicaba el .gguf entero en caché antes de
      // que nosotros lo copiásemos otra vez. Copiamos una sola vez, nosotros.
      // pick() devuelve siempre un array; sin allowMultiSelection trae uno.
      const [result] = await pick({
        type: Platform.OS === 'android' ? ['*/*'] : ['public.data'],
      });

      const fileName = result.name || 'model.gguf';
      const lower = fileName.toLowerCase();
      if (looksLikeMmproj(fileName)) {
        setError(
          'ese archivo es un lector de imágenes (mmproj), no un modelo: se ' +
            'agrega con el + junto al .gguf de su modelo',
        );
        setStatus('error');
        return;
      }
      if (!lower.endsWith('.gguf') && !isLiteRtModel(lower)) {
        setError('El archivo seleccionado no es un modelo .gguf ni .litertlm');
        setStatus('error');
        return;
      }

      setStatus('loading');
      setLoadProgress(0);
      setModelName(fileName);

      const modelPath = await ensureModelCopy(
        result.uri,
        fileName,
        result.size ?? null,
      );

      // Solo ahora se suelta el modelo anterior: si la copia falla,
      // la sesión en curso sigue viva.
      if (hadContext && engineRef.current) {
        try {
          await engineRef.current.release();
        } catch {
          // Ya liberado.
        }
        engineRef.current = null;
      }

      await loadModelFromPath(modelPath, fileName);
      saveModelRef({
        path: modelPath,
        name: fileName,
        sizeBytes: result.size ?? 0,
      });
    } catch (err: any) {
      if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) {
        setStatus(engineRef.current ? 'ready' : 'idle');
        setModelName(engineRef.current ? modelName : null);
        return;
      }
      setError(err?.message || 'Error desconocido al cargar el modelo');
      setStatus('error');
    }
  }, [status, modelName, loadModelFromPath]);

  // ── Gestión de modelos instalados ──
  const listModels = useCallback(async (): Promise<InstalledModel[]> => {
    try {
      if (!(await fs.exists(MODELS_DIR))) {
        return [];
      }
      const files = await fs.ls(MODELS_DIR);
      const models: InstalledModel[] = [];
      const mmprojs = loadMmprojMap();
      for (const fileName of files) {
        const litert = isLiteRtModel(fileName);
        if (!fileName.toLowerCase().endsWith('.gguf') && !litert) {
          continue;
        }
        const path = `${MODELS_DIR}/${fileName}`;
        let sizeBytes = 0;
        try {
          sizeBytes = Number((await fs.stat(path)).size) || 0;
        } catch {
          // Sin tamaño fiable.
        }
        // Metadatos del archivo, no estado de la app: se leen de la cabecera
        // del .gguf sin cargarlo en memoria. Un .litertlm no tiene esa
        // cabecera, y su ventana la decide la carga.
        const info = litert ? {} : await readGgufInfo(path);
        const mmprojFile = litert ? undefined : mmprojs[fileName];
        const mmprojPath = mmprojFile ? `${MMPROJ_DIR}/${mmprojFile}` : null;
        const mmprojBytes = mmprojPath ? await fileSizeOf(mmprojPath) : null;

        models.push({
          name: displayNameFromFileName(fileName),
          fileName,
          path,
          sizeBytes,
          // Estado vivo, leído en el momento de la llamada.
          isLoaded: currentModelPathRef.current === path,
          runtime: litert ? 'litert' : 'llama',
          contextLength: 'contextLength' in info ? info.contextLength : undefined,
          quantization: 'quantization' in info ? info.quantization : undefined,
          // Si el archivo desapareció, no hay lector que mostrar.
          ...(mmprojFile && mmprojBytes != null
            ? {
                mmproj: {
                  fileName: mmprojFile,
                  name: displayNameFromFileName(mmprojFile),
                  sizeBytes: mmprojBytes,
                },
              }
            : {}),
        });
      }
      return models;
    } catch {
      return [];
    }
  }, []);

  const deleteModel = useCallback(
    async (fileName: string) => {
      // fileName llega tal cual está en disco (InstalledModel.fileName): no se
      // reconstruye a partir del nombre visible, que perdió el discriminante.
      const path = `${MODELS_DIR}/${fileName}`;

      // Se consulta el almacén, no una ref que pueda haber quedado obsoleta
      // tras cambiar de modelo.
      if (currentModelPathRef.current === path) {
        await releaseModel();
      } else if (loadModelRef()?.path === path) {
        // No está en memoria pero sí es el modelo que se recargaría al
        // arrancar: hay que soltar la referencia o apuntaría a un hueco.
        clearModelRef();
      }

      try {
        await fs.unlink(path);
      } catch {
        // Ya no estaba.
      }
      forgetGpuFailed(path);
      const mmproj = loadMmprojMap()[fileName];
      if (mmproj) {
        saveMmproj(fileName, null);
        await deleteMmprojIfUnused(mmproj);
      }
      setModelsVersion(v => v + 1);
    },
    [releaseModel],
  );

  const attachMmproj = useCallback(async (model: InstalledModel) => {
    let result;
    try {
      [result] = await pick({
        type: Platform.OS === 'android' ? ['*/*'] : ['public.data'],
      });
    } catch {
      return false; // Cancelado.
    }
    if (!result?.uri) {
      return false;
    }
    const name = result.name || 'mmproj.gguf';
    if (!name.toLowerCase().endsWith('.gguf')) {
      throw new Error('el lector de imágenes es un archivo .gguf (mmproj)');
    }
    await fs.mkdir(MMPROJ_DIR).catch(() => {});
    const mmprojFile = modelFileName(name, result.size ?? null, result.uri);
    const dest = `${MMPROJ_DIR}/${mmprojFile}`;
    // El mismo archivo elegido para otro modelo ya está: se comparte.
    if ((await fileSizeOf(dest)) !== (result.size ?? -1)) {
      await fs.cp(result.uri, dest);
    }
    // Un mmproj se declara con la arquitectura «clip».
    const info = await readGgufInfo(dest);
    if (info.architecture !== 'clip') {
      await deleteMmprojIfUnused(mmprojFile);
      throw new Error(
        'ese archivo no es un lector de imágenes. busca uno que empiece por ' +
          '«mmproj» en la página del modelo',
      );
    }
    const previous = loadMmprojMap()[model.fileName];
    saveMmproj(model.fileName, mmprojFile);
    if (previous && previous !== mmprojFile) {
      await deleteMmprojIfUnused(previous);
    }
    const engine = llamaEngineOf(engineRef.current);
    if (engine && currentModelPathRef.current === model.path) {
      const ok = await engine.setVision(dest);
      setAcceptsImages(ok);
      setVisionError(engine.visionError);
      if (!ok) {
        throw new Error(`el lector no cargó: ${engine.visionError ?? 'sin detalle'}`);
      }
    }
    setModelsVersion(v => v + 1);
    return true;
  }, []);

  const detachMmproj = useCallback(async (model: InstalledModel) => {
    const mmproj = loadMmprojMap()[model.fileName];
    saveMmproj(model.fileName, null);
    const engine = llamaEngineOf(engineRef.current);
    if (engine && currentModelPathRef.current === model.path) {
      await engine.setVision(null);
      setAcceptsImages(false);
      setVisionError(null);
    }
    if (mmproj) {
      await deleteMmprojIfUnused(mmproj);
    }
    setModelsVersion(v => v + 1);
  }, []);

  // ── Ajustes ──
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    // Fuera del actualizador: `setSettings` puede ejecutarse dos veces y
    // arrancar servicios desde ahí sería un efecto secundario escondido.
    // El servicio solo sostiene un .gguf: con un remoto no hay nada que
    // mantener vivo.
    if (patch.keepAlive === true && engineRef.current?.kind === 'local') {
      startKeepAlive(aliveText(modelNameRef.current));
    } else if (patch.keepAlive === false) {
      stopKeepAlive();
    }
    setSettings(prev => {
      const next = {...prev, ...patch};
      settingsRef.current = next;
      saveSettings(next, DEFAULT_SETTINGS.systemPrompt);
      // El system prompt vive en la posición 0 del historial: se sustituye en
      // sitio para que el cambio valga ya en la siguiente generación, sin
      // tocar los turnos que hay debajo.
      const head = messagesRef.current?.[0];
      if (head?.role === 'system') {
        head.content = next.systemPrompt;
      }
      return next;
    });
  }, []);

  // ── Conversación ──

  /**
   * Deja el hook mirando a otra conversación: contexto del LLM, transcript y
   * contadores del turno. El modelo cargado no se toca.
   */
  const adopt = useCallback((restored: StoredMessage[], blocks: StoredBlock[]) => {
    // El prompt de sistema se vuelve a sembrar desde los ajustes: cambiar de
    // conversación no significa quedarse sin instrucciones.
    messagesRef.current = [
      {role: 'system', content: settingsRef.current.systemPrompt},
      ...(restored as ChatMessage[]),
    ];
    blocksRef.current = blocks;
    setDroppedTurns(0);
    setContextUsed(0);
    setLastStats(null);
    // Se lee después de que el almacén haya movido la conversación abierta.
    const id = currentSessionId();
    setCurrentConversationId(id);
    const left = leftDeviceOf(id);
    leftDeviceRef.current = left;
    setConversationLeftDevice(left);
    setConversationVersion(v => v + 1);
  }, []);

  const newConversation = useCallback(() => {
    startNewSession();
    adopt([], []);
  }, [adopt]);

  const openConversation = useCallback(
    (id: string) => {
      const state = openSession(id);
      adopt(state?.messages ?? [], state?.blocks ?? []);
    },
    [adopt],
  );

  const deleteConversation = useCallback(
    (id: string) => {
      const wasOpen = id === currentSessionId();
      deleteSession(id);
      if (wasOpen) {
        // deleteSession ya dejó una conversación en blanco como la abierta.
        adopt([], []);
      } else {
        setConversationVersion(v => v + 1);
      }
    },
    [adopt],
  );

  const listConversations = useCallback(() => loadIndex(), []);
  const currentBlocks = useCallback(() => blocksRef.current, []);

  const hasConversation = useCallback(
    () => (messagesRef.current?.length ?? 0) > 1,
    [],
  );

  // ── Send message (streaming) ──
  const sendMessage = useCallback(
    async (
      text: string,
      onToken: (token: string) => void,
      onSearchCommand?: (query: string) => void,
      onReasoning?: (accumulated: string) => void,
      images?: string[],
    ): Promise<string> => {
      const turnEngine = engineRef.current;
      if (!turnEngine) {
        throw new Error('No hay modelo cargado');
      }
      if (images?.length && !turnEngine.acceptsImages) {
        throw new Error('este modelo no lee imágenes');
      }
      if (generatingRef.current) {
        throw new Error('Ya hay una generación en curso');
      }
      const origin = turnEngine.kind;
      const local = origin === 'local';

      generatingRef.current = true;
      setStatus('generating');
      if (local && settingsRef.current.keepAlive) {
        // El servicio impide que nos maten; el wake lock impide que la CPU se
        // duerma con la pantalla apagada, que es lo que para la generación.
        // Un remoto no retiene nada que proteger: ni lo uno ni lo otro.
        holdCpu();
        updateKeepAlive(ALIVE_GENERATING);
      }
      if (!local && !leftDeviceRef.current) {
        // Se apunta antes de enviar: aunque el turno falle, la conversación
        // ya viajó al proveedor.
        leftDeviceRef.current = true;
        setConversationLeftDevice(true);
      }

      /** Trozos que entregó el motor en el turno, para el registro. */
      let turnDeltas = 0;
      const maxInteractions = local
        ? getMaxInteractions(lowMemoryRef.current)
        : REMOTE_MAX_INTERACTIONS;
      const pushMessage = (message: ChatMessage) => {
        if (!message.content) {
          return;
        }
        const trimmed = trimHistory(
          [...(messagesRef.current ?? []), message],
          maxInteractions,
        );
        messagesRef.current = trimmed.messages;
        if (trimmed.dropped > 0) {
          // La UI lo anuncia: perder turnos en silencio es lo que hacía que
          // el modelo olvidara el código que acababa de escribir.
          setDroppedTurns(n => n + trimmed.dropped);
        }
      };

      /**
       * La petición se arma en el momento de pedirla: la de seguimiento de una
       * búsqueda ya lleva los resultados, y un ajuste cambiado entretanto vale
       * desde la siguiente completion.
       */
      const request = (): ChatRequest => ({
        // El system prompt lleva sus huecos rellenos ({fecha}) solo en lo
        // que viaja al motor: el historial guarda el texto con el hueco.
        messages: (messagesRef.current ?? []).map((m, i) =>
          i === 0 && m.role === 'system' && typeof m.content === 'string'
            ? {...m, content: fillPromptVars(m.content)}
            : m,
        ),
        temperature: settingsRef.current.temperature,
        enableThinking: settingsRef.current.enableThinking,
      });

      /**
       * Lo que escribe el modelo va al interceptor; el razonamiento, directo a
       * la UI. El motor ya entrega el contenido como delta y el razonamiento
       * acumulado, que es lo que consume cada uno.
       */
      const route = (target: CommandInterceptor) => (delta: ChatDelta) => {
        turnDeltas++;
        if (delta.reasoningSoFar) {
          onReasoning?.(delta.reasoningSoFar);
        }
        if (delta.content) {
          target.feed(delta.content);
        }
      };

      /**
       * Una completion que, si el proveedor dice que la conversación no cabe,
       * recorta los mensajes más antiguos y lo intenta una vez más antes de
       * rendirse. Solo si aún no se escribió nada: un turno a medias no se
       * repite por debajo del usuario.
       */
      const completeFitting = async (
        engine: ChatEngine,
        target: CommandInterceptor,
      ): Promise<ChatResult> => {
        try {
          return await engine.complete(request(), route(target));
        } catch (err) {
          if (
            !(err instanceof ProviderError) ||
            err.kind !== 'contextLength' ||
            target.getEmittedText() !== ''
          ) {
            throw err;
          }
          const cut = shrinkToFit(messagesRef.current ?? [], err.contextLimit);
          if (cut.dropped === 0) {
            throw new Error(
              `${err.message}. Ni sin historial cabe: acorta el mensaje o ` +
                'usa un modelo con más ventana.',
            );
          }
          messagesRef.current = cut.messages;
          // Se anuncia como cualquier otro recorte del historial.
          setDroppedTurns(n => n + cut.dropped);
          try {
            return await engine.complete(request(), route(target));
          } catch (again) {
            if (again instanceof ProviderError && again.kind === 'contextLength') {
              throw new Error(
                `${again.message}. Tampoco cabe recortando el historial: ` +
                  'empieza una conversación nueva o usa un modelo con más ventana.',
              );
            }
            throw again;
          }
        }
      };

      // Una sola búsqueda por turno: en cuanto se captura una consulta,
      // esta referencia queda puesta y la completion de seguimiento corre
      // con la intercepción desactivada.
      let pendingQuery: string | null = null;
      const useBuiltInSearch = !onSearchCommand;

      const interceptor = new CommandInterceptor(
        onToken,
        useBuiltInSearch
          ? query => {
              pendingQuery = query;
              // Aborta la generación: la completion RESUELVE con
              // `interrupted: true`, no rechaza.
              engineRef.current?.stop().catch(() => {});
            }
          : onSearchCommand,
      );

      // El trozo de página que acompaña a los resultados se lee entero
      // antes de responder: en un .gguf en CPU cada 100 tokens son unos
      // 7 s, en GPU o en remoto casi nada.
      const fastReader =
        turnEngine.kind === 'remote' ||
        ('runtime' in turnEngine &&
          turnEngine.runtime === 'litert' &&
          'gpu' in turnEngine &&
          turnEngine.gpu === true);
      const searchOptions = fastReader
        ? {pageChars: PAGE_CHARS_FAST, snippetChars: SNIPPET_CHARS_FAST}
        : {pageChars: PAGE_CHARS_SLOW, snippetChars: SNIPPET_CHARS_SLOW};

      /**
       * La completion que responde con los resultados ya en el historial.
       * Una búsqueda por turno: si el modelo vuelve a escribir [BUSCAR:…]
       * no dispara nada, pero tampoco se muestra. Antes salía como texto
       * literal, y Gemma 4 E2B reincide justo cuando la búsqueda no trajo
       * nada, que es cuando menos se entiende.
       */
      const answerWithResults = async (
        engine: ChatEngine,
        uiPrefix: string,
      ): Promise<string> => {
        let uiText = uiPrefix;
        let searchedAgain = false;
        const followUp = new CommandInterceptor(onToken, () => {
          searchedAgain = true;
        });
        const followResult = await completeFitting(engine, followUp);
        followUp.flush();
        if (searchedAgain && followUp.getEmittedText().trim() === '') {
          // Sin nada más que el comando, la respuesta quedaría en blanco.
          onToken(SEARCH_AGAIN_FEEDBACK);
          uiText += SEARCH_AGAIN_FEEDBACK;
        }

        // Los timings son los de esta completion: es la respuesta que el
        // usuario tiene delante.
        turnStatsRef.current = toStats(
          followResult,
          origin,
          followResult.interrupted,
        );
        setLastStats(turnStatsRef.current);
        setContextUsed(followResult.contextTokens);

        pushMessage({role: 'assistant', content: followUp.getHistoryText()});
        return uiText + followUp.getEmittedText();
      };

      turnStatsRef.current = null;
      turnSourcesRef.current = null;
      pushMessage({
        role: 'user',
        content: text,
        ...(images?.length ? {images} : {}),
      });

      // Para el registro (lib/logFile): cuándo empezó el turno y, con un
      // modelo local, la memoria libre mientras genera. Un cuelgue a mitad
      // de respuesta no deja la línea [turno] del final.
      console.info(
        `[turno] empieza · ${modelNameRef.current ?? 'sin modelo'} · ` +
          `${text.length} car. · historial ${messagesRef.current?.length ?? 0} mensajes` +
          (images?.length ? ` · ${images.length} imagen` : ''),
      );
      const turnStarted = Date.now();
      const memoryLog = local
        ? setInterval(() => {
            readAvailableMemory().then(free =>
              console.info(
                `[memoria] generando ${Math.round((Date.now() - turnStarted) / 1000)} s · ` +
                  `libre ${free != null ? Math.round(free / 1024 ** 2) : '?'} MB · ` +
                  `${turnDeltas} trozos`,
              ),
            );
          }, TURN_MEMORY_LOG_MS)
        : null;

      try {
        /* ── Búsqueda antes de preguntar ── */

        // Para "¿a cuánto está el dólar hoy?" y similares la app no espera a
        // que el modelo lo pida: los chicos a veces contestan de memoria.
        // Solo en local, que es donde están los modelos que no obedecen; un
        // remoto sigue el prompt.
        // Con una imagen la pregunta es sobre ella: nada que buscar antes.
        if (local && useBuiltInSearch && !images?.length && needsFreshData(text)) {
          onToken(SEARCH_FEEDBACK);
          const searchResult = await ejecutarBusqueda(
            freshQuery(text),
            searchOptions,
            keepSources,
          );
          const engine = engineRef.current;
          if (engine !== turnEngine) {
            onToken(RELEASED_FEEDBACK);
            return SEARCH_FEEDBACK + RELEASED_FEEDBACK;
          }
          // La pregunta ya está en el historial (se guarda antes de esperar
          // nada); los resultados van en el mismo mensaje y no en otro de
          // usuario seguido, que LiteRT tomaría como una conversación nueva.
          const history = messagesRef.current ?? [];
          const last = history[history.length - 1];
          if (last?.role === 'user' && last.content === text) {
            messagesRef.current = [
              ...history.slice(0, -1),
              {role: 'user', content: `${text}\n\n${searchResult}`},
            ];
          } else {
            pushMessage({role: 'user', content: searchResult});
          }
          const failed = failedFeedback(searchResult);
          if (failed) {
            onToken(failed);
          }
          return await answerWithResults(engine, SEARCH_FEEDBACK + failed);
        }

        const result = await completeFitting(turnEngine, interceptor);
        interceptor.flush();

        // `interrupted` sin consulta pendiente = el usuario pulsó detener.
        const stoppedByUser = result.interrupted && pendingQuery === null;

        // Solo prosa: [BUSCAR:…] nunca entra en messagesRef.
        pushMessage({role: 'assistant', content: interceptor.getHistoryText()});

        if (pendingQuery === null || stoppedByUser) {
          // Sin RAG la primera completion ES la respuesta que se está leyendo.
          // Si el usuario paró, el dato se marca parcial en vez de ocultarse.
          turnStatsRef.current = toStats(
            result,
            origin,
            result.interrupted,
            stoppedByUser,
          );
          setLastStats(turnStatsRef.current);
          setContextUsed(result.contextTokens);
          return interceptor.getEmittedText();
        }

        /* ── Rama RAG ── */

        // El feedback visual lo emite quien llama, no el interceptor,
        // para que no aparezca en la completion de seguimiento.
        onToken(SEARCH_FEEDBACK);
        const uiText = interceptor.getEmittedText() + SEARCH_FEEDBACK;

        const searchResult = await ejecutarBusqueda(
          pendingQuery,
          searchOptions,
          keepSources,
        );

        // El modelo puede haberse liberado o cambiado durante la búsqueda:
        // borrar el cargado o elegir otro lo suelta de inmediato. Se sale con
        // lo ya escrito y sin meter los resultados en el historial, que se
        // quedarían sin respuesta; otro modelo no termina la frase de este.
        const engine = engineRef.current;
        if (engine !== turnEngine) {
          onToken(RELEASED_FEEDBACK);
          // La métrica que queda es la de la primera completion, y está
          // incompleta: se marca parcial en vez de ocultarse.
          turnStatsRef.current = toStats(result, origin, true);
          setLastStats(turnStatsRef.current);
          setContextUsed(result.contextTokens);
          return uiText + RELEASED_FEEDBACK;
        }

        pushMessage({role: 'user', content: searchResult});
        const failed = failedFeedback(searchResult);
        if (failed) {
          onToken(failed);
        }
        return await answerWithResults(engine, uiText + failed);
      } catch (err: any) {
        // Solo errores reales: la interrupción ya no pasa por aquí.
        // Una generación fallida no deja métrica válida que mostrar.
        turnStatsRef.current = null;
        setLastStats(null);
        interceptor.flush();
        pushMessage({role: 'assistant', content: interceptor.getHistoryText()});
        throw err;
      } finally {
        if (memoryLog) {
          clearInterval(memoryLog);
        }
        generatingRef.current = false;
        if (local) {
          releaseCpu();
          updateKeepAlive(aliveText(modelNameRef.current));
        }
        if (engineRef.current) {
          setStatus('ready');
        }
        if (local) {
          refreshProcessMemory();
        }
      }
    },
    [refreshProcessMemory, keepSources],
  );

  // ── Stop generation ──
  const completeAside = useCallback(
    async (request: ChatRequest): Promise<ChatResult> => {
      const engine = engineRef.current;
      if (!engine) {
        throw new Error('No hay modelo cargado');
      }
      if (generatingRef.current) {
        throw new Error('Ya hay una generación en curso');
      }
      const local = engine.kind === 'local';
      generatingRef.current = true;
      setStatus('generating');
      if (local && settingsRef.current.keepAlive) {
        holdCpu();
        updateKeepAlive(ALIVE_GENERATING);
      }
      try {
        return await engine.complete(request, () => {});
      } finally {
        generatingRef.current = false;
        if (local) {
          releaseCpu();
          updateKeepAlive(aliveText(modelNameRef.current));
        }
        if (engineRef.current) {
          setStatus('ready');
        }
      }
    },
    [],
  );

  const stopGeneration = useCallback(async () => {
    if (engineRef.current && generatingRef.current) {
      await engineRef.current.stop();
    }
  }, []);

  // ── Derived state ──
  const isInputBlocked =
    status === 'picking' || status === 'loading' || status === 'generating';

  return {
    status,
    modelName,
    error,
    loadProgress,
    gpuEnabled,
    gpuError,
    localRuntime,
    acceptsImages,
    reducedLoad,
    memoryWarning,
    memoryExit,
    gpuChoice,
    lowMemory,
    checkModelFit,
    checkGpuStrain,
    pickAndLoadModel,
    sendMessage,
    stopGeneration,
    completeAside,
    releaseModel,
    lastStats,
    turnStats,
    turnSources,
    // En remoto, sin cuenta del proveedor no hay ocupación que enseñar.
    contextUsage:
      contextTotal > 0 && (activeModel?.kind !== 'remote' || contextUsed > 0)
        ? {used: contextUsed, total: contextTotal}
        : null,
    processMemory,
    refreshProcessMemory,
    listModels,
    modelsVersion,
    deleteModel,
    attachMmproj,
    detachMmproj,
    visionError,
    loadModelByPath,
    settings,
    updateSettings,

    usingJinja,
    droppedTurns,
    stoppedInBackground,
    newConversation,
    openConversation,
    deleteConversation,
    listConversations,
    currentBlocks,
    conversationVersion,
    currentConversationId,
    hasConversation,

    initialBlocks: restoredRef.current?.blocks ?? [],
    persistChat,
    persistPartial,
    isInputBlocked,

    activeModel,
    activeProvider: providerTagOf(activeModel),
    conversationLeftDevice,
    selectRemoteModel,
  };
}
