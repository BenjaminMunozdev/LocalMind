/**
 * Lo que el hook useLlamaModel le ofrece a las pantallas. Es el contrato con
 * la interfaz: la reestructuración en módulos (lib/turn, lib/chats,
 * lib/engines…) no lo cambió.
 */

import type {ChatRequest, ChatResult, FileRef} from '../lib/chat/types';
import type {ChatIndex, ProviderTag, StoredBlock, TurnRef} from '../lib/chats';
import type {GpuStrain} from '../lib/engines/litert';
import type {InstalledModel} from '../lib/models';
import type {SearchSource} from '../lib/search';
import type {ActiveModel, Settings} from '../lib/storage';
import type {GenerationStats} from '../lib/turn';

export type ModelStatus =
  | 'idle'
  | 'picking'
  | 'loading'
  | 'ready'
  | 'generating'
  | 'error';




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
  /** Un MoE que va a leer sus expertos del almacenamiento (ver LoadPlan). */
  fromStorage?: boolean;
}

export interface LoadOptions {
  /**
   * Un .litertlm en CPU (true) o en GPU (false), y la elección queda guardada
   * para ese archivo. Sin ella, vale la guardada; si no hay, GPU.
   */
  cpu?: boolean;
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
    /** El id del bloque del usuario: marca los mensajes del turno. */
    turnId?: string,
    /** Documentos adjuntos (ver lib/attachments). */
    files?: FileRef[],
  ) => Promise<string>;
  /**
   * Quita del historial del modelo un turno y todo lo que vino después, para
   * editarlo o regenerarlo. `turns` va del turno que se quita al último;
   * `previous` es el de justo antes, si hay. No toca la pantalla ni el disco:
   * lo guarda el turno que sigue.
   */
  rewindTo: (turns: TurnRef[], previous?: TurnRef) => void;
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
  /** Tamaño de la ventana del modelo activo en tokens; 0 si no se sabe. */
  contextWindow?: number;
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
  /** Marca o desmarca una conversación como favorita. */
  setConversationFavorite: (id: string, favorite: boolean) => void;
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
