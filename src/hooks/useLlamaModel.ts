import {useState, useRef, useEffect, useCallback} from 'react';
import {AppState, Platform} from 'react-native';
import {
  initLlama,
  type LlamaContext,
  type TokenData,
  type RNLlamaOAICompatibleMessage,
  type NativeCompletionResult,
} from 'llama.rn';
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import DeviceInfo from 'react-native-device-info';
import {CommandInterceptor} from '../lib/CommandInterceptor';
import {ejecutarBusqueda} from '../lib/WebSearchService';
import {readGgufInfo} from '../lib/ggufInfo';
import {
  holdCpu,
  releaseCpu,
  startKeepAlive,
  stopKeepAlive,
  updateKeepAlive,
} from '../lib/keepAlive';
import {
  deleteSession,
  clearModelRef,
  currentSessionId,
  loadChatState,
  loadIndex,
  openSession,
  loadModelRef,
  loadSettings,
  saveChatState,
  startNewSession,
  saveModelRef,
  saveSettings,
  type Settings,
  type ChatIndex,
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
  /** Ventana de contexto que declara el .gguf, si se pudo leer. */
  contextLength?: number;
  /** Cuantización del .gguf, si se pudo leer. */
  quantization?: string;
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
  /** La generación se cortó antes de terminar: el dato está incompleto. */
  partial: boolean;
  /**
   * Por qué paró. Con n_predict sin tope, 'contextFull' es el límite real y
   * el único que el usuario necesita ver anunciado.
   */
  stopReason: StopReason;
}

/**
 * 'eos'         terminó de hablar
 * 'contextFull' se agotó la ventana a mitad de frase
 * 'word'        chocó con una stop word
 * 'limit'       agotó n_predict (no debería ocurrir con -1)
 * 'stopped'     el usuario pulsó detener
 */
export type StopReason = 'eos' | 'contextFull' | 'word' | 'limit' | 'stopped';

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

export interface UseLlamaModel {
  status: ModelStatus;
  modelName: string | null;
  error: string | null;
  loadProgress: number;
  gpuEnabled: boolean;
  lowMemory: boolean;

  pickAndLoadModel: () => Promise<void>;
  sendMessage: (
    text: string,
    onToken: (token: string) => void,
    onSearchCommand?: (query: string) => void,
    /** Razonamiento acumulado, si el modelo lo emite y hay parseo de chat. */
    onReasoning?: (accumulated: string) => void,
  ) => Promise<string>;
  stopGeneration: () => Promise<void>;
  releaseModel: () => Promise<void>;

  /** Métricas de la última completion, o null si aún no hubo ninguna. */
  lastStats: GenerationStats | null;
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
  loadModelByPath: (path: string, name: string) => Promise<void>;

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
}

/* ─── Constants ─── */

const SYSTEM_PROMPT =
  'Eres un asistente de IA. Si el usuario pregunta por eventos recientes, ' +
  'noticias, o información que desconoces, DEBES buscar en internet usando ' +
  'exactamente este formato: [BUSCAR:tu consulta]. El sistema pausará tu ' +
  'respuesta, realizará la búsqueda y te devolverá los resultados con el ' +
  'prefijo [RESULTADO WEB]. Usa esos resultados para continuar tu respuesta ' +
  'de forma natural.';

/**
 * Valores de fábrica. El contexto en null es "automático": lo decide la RAM
 * del dispositivo en getInitParams, como hasta ahora.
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

const RAM_THRESHOLD = 8 * 1024 * 1024 * 1024; // 8 GB in bytes

/** Lo que dice la notificación permanente en cada estado. */
const aliveText = (name: string | null) => `${name ?? 'modelo'} en memoria`;
const ALIVE_GENERATING = 'generando respuesta';

/**
 * Ventana por defecto. 2048 se llenaba en una docena de mensajes. El detector
 * de RAM ya solo sirve para bajarla en equipos que no la aguantan.
 */
export const AUTO_CTX = 8192;
export const AUTO_CTX_LOW = 4096;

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
const RELEASED_FEEDBACK =
  '\n> [Modelo liberado durante la búsqueda. La respuesta queda a medias.]\n';

/**
 * Con jinja los tokens de fin salen de los metadatos del modelo, así que esta
 * lista solo actúa de red por si la plantilla no los declara. Era larga
 * cuando formaábamos el prompt a mano; una stop word de más corta respuestas
 * legítimas, así que se queda en el mínimo.
 */
const STOP_WORDS_JINJA = ['</s>'];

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
 * Init params por nivel de memoria. `contextTokens` es la preferencia del
 * usuario: si la hay manda sobre el automático, y si el contexto no cabe en
 * RAM sigue existiendo el intento de reserva.
 */
function getInitParams(isLowMemory: boolean, contextTokens: number | null) {
  return {
    primary: {
      n_ctx: contextTokens ?? (isLowMemory ? AUTO_CTX_LOW : AUTO_CTX),
      n_batch: isLowMemory ? 512 : 1024,
      n_gpu_layers: 99,
      use_mlock: false,
      use_mmap: true,
    },
    fallback: {
      n_ctx: isLowMemory ? 1024 : 2048,
      n_batch: 256,
      n_gpu_layers: 0,
      use_mlock: false,
      use_mmap: true,
    },
  };
}

/**
 * Traduce los timings crudos de llama.rn a las métricas que ve la UI.
 * `partial` viene de si la generación se cortó, no de los timings.
 */
/** Motivo del corte, leído del resultado nativo. No se infiere del texto. */
function toStopReason(
  result: NativeCompletionResult,
  stoppedByUser: boolean,
): StopReason {
  if (stoppedByUser) {
    return 'stopped';
  }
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

function toStats(
  result: NativeCompletionResult,
  partial: boolean,
  stoppedByUser = false,
): GenerationStats {
  const {timings} = result;
  return {
    tokensPerSecond: timings?.predicted_per_second ?? 0,
    msPerToken: timings?.predicted_per_token_ms ?? 0,
    promptMs: timings?.prompt_ms ?? 0,
    tokensPredicted: result.tokens_predicted ?? 0,
    partial,
    stopReason: toStopReason(result, stoppedByUser),
  };
}

/** Max interaction pairs to retain in the sliding window. */
function getMaxInteractions(isLowMemory: boolean): number {
  return isLowMemory ? 2 : 8;
}

/* ─── Almacenamiento de modelos ─── */

const {fs} = ReactNativeBlobUtil;

/**
 * Los .gguf viven en almacenamiento propio, no en caché: el sistema puede
 * vaciar CacheDir en cualquier momento y la ruta persistida quedaría muerta.
 * Este directorio está excluido del backup y de la transferencia entre
 * dispositivos (ver res/xml/backup_rules.xml y data_extraction_rules.xml).
 */
const MODELS_DIR = `${fs.dirs.DocumentDir}/models`;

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
  const base = safe.toLowerCase().endsWith('.gguf')
    ? safe.slice(0, -'.gguf'.length)
    : safe;
  const discriminator =
    sizeBytes != null && sizeBytes > 0
      ? sizeBytes.toString(36)
      : shortHash(sourceUri);
  return `${base}.${discriminator}.gguf`;
}

/** Deshace modelFileName para mostrar el nombre original al usuario. */
export function displayNameFromFileName(fileName: string): string {
  const match = fileName.match(/^(.*)\.[a-z0-9]+\.gguf$/i);
  return match ? `${match[1]}.gguf` : fileName;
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
  messages: RNLlamaOAICompatibleMessage[],
  maxInteractions: number,
): {messages: RNLlamaOAICompatibleMessage[]; dropped: number} {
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
  // y decidir si hay que recargar. La verdad de qué modelo está en memoria es
  // currentModelPathRef; la del modelo persistido, loadModelRef().
  const bootModelRef = useRef<ReturnType<typeof loadModelRef> | undefined>(
    undefined,
  );
  if (bootModelRef.current === undefined) {
    bootModelRef.current = loadModelRef();
  }

  const [status, setStatus] = useState<ModelStatus>(
    bootModelRef.current ? 'loading' : 'idle',
  );
  const [modelName, setModelName] = useState<string | null>(
    bootModelRef.current?.name ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);
  const [gpuEnabled, setGpuEnabled] = useState(false);
  const [lowMemory, setLowMemory] = useState(true); // pessimistic default
  const [lastStats, setLastStats] = useState<GenerationStats | null>(null);
  // El denominador es el n_ctx efectivo de la carga, que puede ser el de
  // reserva si el primario se quedó sin memoria.
  const [contextTotal, setContextTotal] = useState(0);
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
   * Si el contexto vivo acepta la plantilla jinja del propio .gguf. Se prueba
   * al cargar, no en cada completion: un modelo sin plantilla válida cae a la
   * ruta heredada en vez de dejar de funcionar.
   */
  const jinjaRef = useRef(true);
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

  const contextRef = useRef<LlamaContext | null>(null);
  /** Ruta del modelo que está ahora en memoria. */
  const currentModelPathRef = useRef<string | null>(
    bootModelRef.current?.path ?? null,
  );
  const messagesRef = useRef<RNLlamaOAICompatibleMessage[] | null>(null);
  if (messagesRef.current === null) {
    messagesRef.current = [
      // El prompt de sistema no se persiste con el chat: se reinyecta aquí
      // desde los ajustes, así editarlo no toca las conversaciones guardadas.
      {role: 'system', content: settingsRef.current.systemPrompt},
      ...((restoredRef.current?.messages ??
        []) as RNLlamaOAICompatibleMessage[]),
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

  /**
   * Pendiente mientras hay una completion nativa en vuelo. Es lo único que hay
   * que esperar antes de soltar el contexto: liberarlo con la generación
   * dentro de llama.cpp es una carrera. El resto del turno —la búsqueda web,
   * por ejemplo— puede durar lo que quiera y ya sabe sobrevivir a que el
   * contexto desaparezca debajo.
   */
  const completionRef = useRef<Promise<void> | null>(null);
  /** Modelo soltado a propósito al salir, para recargarlo al volver. */
  const autoReleasedRef = useRef<{path: string; name: string} | null>(null);

  /** Detiene la generación en curso y espera a que cierre. Nunca lanza. */
  const settleGeneration = useCallback(async () => {
    if (!generatingRef.current) {
      return;
    }
    try {
      await contextRef.current?.stopCompletion();
    } catch {
      // Ya estaba parada.
    }
    try {
      await completionRef.current;
    } catch {
      // El error del turno lo gestiona quien lo lanzó.
    }
  }, []);

  /** Envuelve una completion para poder esperar a que desenrolle. */
  const runCompletion = useCallback(
    async (
      ctx: LlamaContext,
      params: Parameters<LlamaContext['completion']>[0],
      onToken: (data: TokenData) => void,
    ): Promise<NativeCompletionResult> => {
      let done = () => {};
      completionRef.current = new Promise<void>(resolve => {
        done = resolve;
      });
      try {
        return await ctx.completion(params, onToken);
      } finally {
        done();
        completionRef.current = null;
      }
    },
    [],
  );

  /* ── Persistencia del chat ── */

  const persistChat = useCallback((blocks: StoredBlock[]) => {
    blocksRef.current = blocks;
    saveChatState(
      blocks,
      (messagesRef.current ?? []) as StoredMessage[],
      modelNameRef.current,
    );
  }, []);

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
      );
    },
    [],
  );

  /* ── Carga de un modelo ya instalado ── */

  const loadModelFromPath = useCallback(
    async (path: string, name: string): Promise<void> => {
      setStatus('loading');
      setLoadProgress(0);
      setModelName(name);
      setError(null);

      const {primary, fallback} = getInitParams(
        lowMemoryRef.current,
        settingsRef.current.contextTokens,
      );
      let context: LlamaContext;
      let effectiveCtx = primary.n_ctx;
      try {
        context = await initLlama({model: path, ...primary}, progress =>
          setLoadProgress(Math.round(progress)),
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
            setLoadProgress(Math.round(progress)),
          );
          effectiveCtx = fallback.n_ctx;
        } catch (retryError: any) {
          throw new Error(
            'Sin RAM suficiente para este modelo, incluso en modo reducido. ' +
              'Prueba con un modelo más pequeño (Q2_K, Q3_K_S). ' +
              `Detalle: ${retryError?.message || retryError}`,
          );
        }
      }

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
      jinjaRef.current = jinjaOk;
      setUsingJinja(jinjaOk);

      contextRef.current = context;
      currentModelPathRef.current = path;
      setContextTotal(effectiveCtx);
      setContextUsed(0);
      setGpuEnabled(context.gpu);
      setLoadProgress(100);
      setStatus('ready');
      setModelsVersion(v => v + 1);
      refreshProcessMemory();
      if (settingsRef.current.keepAlive) {
        startKeepAlive(aliveText(name));
      }
    },
    [refreshProcessMemory],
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
      if (!saved || cancelled) {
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
          setStatus('idle');
        }
        return;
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
      const ctx = contextRef.current;
      if (ctx) {
        // El archivo del modelo se conserva: el borrado es explícito.
        ctx.release().catch(() => {});
      }
    };
  }, [loadModelFromPath]);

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
      if (settingsRef.current.keepAlive || !contextRef.current || !path) {
        return;
      }
      const name = modelNameRef.current ?? path;
      const wasGenerating = generatingRef.current;
      // Se apunta antes de soltar: si el sistema nos mata durante el proceso,
      // el arranque en frío recarga igual desde la referencia persistida.
      autoReleasedRef.current = {path, name};

      const releaseForBackground = async () => {
        await settleGeneration();
        const ctx = contextRef.current;
        contextRef.current = null;
        try {
          await ctx?.release();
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

    if (contextRef.current) {
      try {
        await contextRef.current.release();
      } catch {
        // Context already released.
      }
      contextRef.current = null;
    }

    // Liberar el modelo no borra la conversación: el transcript y el contexto
    // siguen siendo del usuario y se reaprovechan si vuelve a cargar uno.
    generatingRef.current = false;
    currentModelPathRef.current = null;
    setContextTotal(0);
    setContextUsed(0);
    clearModelRef();
    setModelsVersion(v => v + 1);
    refreshProcessMemory();
    setModelName(null);
    setGpuEnabled(false);
    setLoadProgress(0);
    setError(null);
    setStatus('idle');
    autoReleasedRef.current = null;
  }, [refreshProcessMemory, settleGeneration]);

  // ── Cargar un modelo instalado por su ruta ──
  const loadModelByPath = useCallback(
    async (path: string, name: string) => {
      if (contextRef.current) {
        try {
          await contextRef.current.release();
        } catch {
          // Ya liberado.
        }
        contextRef.current = null;
      }
      try {
        await loadModelFromPath(path, name);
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

    const hadContext = contextRef.current !== null;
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
      if (!fileName.toLowerCase().endsWith('.gguf')) {
        setError('El archivo seleccionado no es un modelo .gguf');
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
      if (hadContext && contextRef.current) {
        try {
          await contextRef.current.release();
        } catch {
          // Ya liberado.
        }
        contextRef.current = null;
      }

      await loadModelFromPath(modelPath, fileName);
      saveModelRef({
        path: modelPath,
        name: fileName,
        sizeBytes: result.size ?? 0,
      });
    } catch (err: any) {
      if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) {
        setStatus(contextRef.current ? 'ready' : 'idle');
        setModelName(contextRef.current ? modelName : null);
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
      for (const fileName of files) {
        if (!fileName.toLowerCase().endsWith('.gguf')) {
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
        // del .gguf sin cargarlo en memoria.
        const info = await readGgufInfo(path);

        models.push({
          name: displayNameFromFileName(fileName),
          fileName,
          path,
          sizeBytes,
          // Estado vivo, leído en el momento de la llamada.
          isLoaded: currentModelPathRef.current === path,
          contextLength: info.contextLength,
          quantization: info.quantization,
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
      setModelsVersion(v => v + 1);
    },
    [releaseModel],
  );

  // ── Ajustes ──
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    // Fuera del actualizador: `setSettings` puede ejecutarse dos veces y
    // arrancar servicios desde ahí sería un efecto secundario escondido.
    if (patch.keepAlive === true && contextRef.current) {
      startKeepAlive(aliveText(modelNameRef.current));
    } else if (patch.keepAlive === false) {
      stopKeepAlive();
    }
    setSettings(prev => {
      const next = {...prev, ...patch};
      settingsRef.current = next;
      saveSettings(next);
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
      ...(restored as RNLlamaOAICompatibleMessage[]),
    ];
    blocksRef.current = blocks;
    setDroppedTurns(0);
    setContextUsed(0);
    setLastStats(null);
    // Se lee después de que el almacén haya movido la conversación abierta.
    setCurrentConversationId(currentSessionId());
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
    ): Promise<string> => {
      if (!contextRef.current) {
        throw new Error('No hay modelo cargado');
      }
      if (generatingRef.current) {
        throw new Error('Ya hay una generación en curso');
      }

      generatingRef.current = true;
      setStatus('generating');
      if (settingsRef.current.keepAlive) {
        // El servicio impide que nos maten; el wake lock impide que la CPU se
        // duerma con la pantalla apagada, que es lo que para la generación.
        holdCpu();
        updateKeepAlive(ALIVE_GENERATING);
      }

      const maxInteractions = getMaxInteractions(lowMemoryRef.current);
      const pushMessage = (message: RNLlamaOAICompatibleMessage) => {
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
       * Con jinja manda la plantilla del propio .gguf: de ahí salen los tokens
       * de fin y el bloque de razonamiento, y por eso la lista de stop words
       * se queda en el mínimo. Sin jinja, la ruta heredada las necesita todas.
       */
      const chatParams = () => ({
        messages: [...(messagesRef.current ?? [])],
        ...COMPLETION_PARAMS,
        temperature: settingsRef.current.temperature,
        ...(jinjaRef.current
          ? {
              jinja: true,
              enable_thinking: settingsRef.current.enableThinking,
              stop: STOP_WORDS_JINJA,
            }
          : {stop: STOP_WORDS}),
      });

      /**
       * Reparte cada token entre respuesta y razonamiento.
       *
       * Ojo con la semántica: `content` y `reasoning_content` llegan
       * ACUMULADOS —parseChatOutput parsea todo el texto generado hasta ese
       * momento—, mientras que `token` sí es un delta. Así que el delta de
       * contenido se calcula aquí. Sin jinja no hay parseo y el token crudo
       * es lo único que hay.
       */
      const makeRouter = (target: CommandInterceptor) => {
        let sent = '';
        return {
          feed(data: TokenData) {
            if (!jinjaRef.current) {
              if (data.token) {
                // `sent` también cuenta aquí: si no, flushFinal repetiría
                // todo el texto al cerrar.
                sent += data.token;
                target.feed(data.token);
              }
              return;
            }
            if (data.reasoning_content) {
              onReasoning?.(data.reasoning_content);
            }
            if (data.content !== undefined) {
              const delta = data.content.slice(sent.length);
              sent = data.content;
              if (delta) {
                target.feed(delta);
              }
            }
          },
          /**
           * Red de seguridad: si el parseo parcial falló en todos los tokens,
           * la UI se habría quedado vacía. El resultado final sí trae el texto.
           */
          flushFinal(finalText: string) {
            if (finalText.length > sent.length) {
              target.feed(finalText.slice(sent.length));
              sent = finalText;
            }
          },
        };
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
              // Aborta la generación: llama.rn RESUELVE la promesa con
              // `interrupted: true`, no la rechaza.
              contextRef.current?.stopCompletion();
            }
          : onSearchCommand,
      );

      pushMessage({role: 'user', content: text});

      const router = makeRouter(interceptor);

      try {
        const result = await runCompletion(
          contextRef.current!,
          chatParams(),
          (data: TokenData) => router.feed(data),
        );
        // El contenido ya viene filtrado de razonamiento cuando hay parseo.
        router.flushFinal(result.content || result.text || '');
        interceptor.flush();

        // `interrupted` sin consulta pendiente = el usuario pulsó detener.
        const stoppedByUser = result.interrupted && pendingQuery === null;

        // Solo prosa: [BUSCAR:…] nunca entra en messagesRef.
        pushMessage({role: 'assistant', content: interceptor.getHistoryText()});

        if (pendingQuery === null || stoppedByUser) {
          // Sin RAG la primera completion ES la respuesta que se está leyendo.
          // Si el usuario paró, el dato se marca parcial en vez de ocultarse.
          setLastStats(toStats(result, result.interrupted, stoppedByUser));
          setContextUsed(result.tokens_evaluated ?? 0);
          return interceptor.getEmittedText();
        }

        /* ── Rama RAG ── */

        // El feedback visual lo emite quien llama, no el interceptor,
        // para que no aparezca en la completion de seguimiento.
        onToken(SEARCH_FEEDBACK);
        let uiText = interceptor.getEmittedText() + SEARCH_FEEDBACK;

        const searchResult = await ejecutarBusqueda(pendingQuery);

        // El contexto puede haberse liberado durante la búsqueda: borrar el
        // modelo cargado libera de inmediato. Se sale con lo ya escrito y sin
        // meter los resultados en el historial, que se quedarían sin respuesta.
        const ctx = contextRef.current;
        if (!ctx) {
          onToken(RELEASED_FEEDBACK);
          // La métrica que queda es la de la primera completion, y está
          // incompleta: se marca parcial en vez de ocultarse.
          setLastStats(toStats(result, true));
          setContextUsed(result.tokens_evaluated ?? 0);
          return uiText + RELEASED_FEEDBACK;
        }

        pushMessage({role: 'user', content: searchResult});

        // Intercepción desactivada: si el modelo vuelve a escribir
        // [BUSCAR:…] se trata como texto normal y no dispara nada.
        const followUp = new CommandInterceptor(onToken, () => {}, {
          interceptCommands: false,
        });
        const followRouter = makeRouter(followUp);

        const followResult = await runCompletion(ctx, chatParams(), (data: TokenData) =>
          followRouter.feed(data),
        );
        followRouter.flushFinal(followResult.content || followResult.text || '');
        followUp.flush();

        // En un turno con RAG se reportan los timings de la segunda
        // completion: es la respuesta que el usuario tiene delante.
        setLastStats(toStats(followResult, followResult.interrupted));
        setContextUsed(followResult.tokens_evaluated ?? 0);

        pushMessage({role: 'assistant', content: followUp.getHistoryText()});
        uiText += followUp.getEmittedText();
        return uiText;
      } catch (err: any) {
        // Solo errores reales: la interrupción ya no pasa por aquí.
        // Una generación fallida no deja métrica válida que mostrar.
        setLastStats(null);
        interceptor.flush();
        pushMessage({role: 'assistant', content: interceptor.getHistoryText()});
        throw err;
      } finally {
        generatingRef.current = false;
        releaseCpu();
        updateKeepAlive(aliveText(modelNameRef.current));
        if (contextRef.current) {
          setStatus('ready');
        }
        refreshProcessMemory();
      }
    },
    [refreshProcessMemory, runCompletion],
  );

  // ── Stop generation ──
  const stopGeneration = useCallback(async () => {
    if (contextRef.current && generatingRef.current) {
      await contextRef.current.stopCompletion();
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
    lowMemory,
    pickAndLoadModel,
    sendMessage,
    stopGeneration,
    releaseModel,
    lastStats,
    contextUsage: contextTotal > 0 ? {used: contextUsed, total: contextTotal} : null,
    processMemory,
    refreshProcessMemory,
    listModels,
    modelsVersion,
    deleteModel,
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
  };
}
