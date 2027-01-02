/**
 * Contrato de chat común a todos los motores.
 *
 * Tiene la forma del protocolo de OpenAI porque es el que hablan tanto los
 * proveedores remotos como la plantilla jinja de llama.rn: así el mismo
 * historial viaja a cualquiera de los dos sin traducir nada más que lo que
 * un motor concreto no sepa leer.
 *
 * Las herramientas están en el contrato desde el principio aunque hoy no las
 * mande nadie. El modo agéntico las va a necesitar, y añadirlas después
 * obligaría a reescribir los dos motores y a migrar el historial guardado.
 */

/* ─── Herramientas ─── */

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    /** JSON Schema de los argumentos. */
    parameters?: Record<string, unknown>;
  };
}

export type ToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | {type: 'function'; function: {name: string}};

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    /**
     * JSON crudo, tal como lo escribió el modelo. No se parsea aquí: validarlo
     * es cosa de quien ejecute la herramienta, y un JSON roto es un error del
     * modelo que hay que poder enseñar, no tragarse.
     */
    arguments: string;
  };
}

/* ─── Mensajes ─── */

/**
 * El turno de la conversación al que pertenece un mensaje: el id del bloque
 * del usuario que lo abrió. Sirve para editar y regenerar, que recortan el
 * historial justo antes de un turno aunque haya habido búsquedas en medio.
 * Es de la app: `buildRequest` lo quita y no llega a ningún motor.
 */
type InTurn = {turn?: string};

/**
 * Un documento adjunto: su texto quedó en `path` (ver lib/attachments). El
 * mensaje guarda solo la referencia; `buildRequest` pone el texto al viajar.
 */
export interface FileRef {
  name: string;
  path: string;
  /** Bytes del archivo original. */
  size: number;
  kind: 'docx' | 'xlsx' | 'pdf';
  /** Caracteres del texto que viajan: todo, o el comienzo si no cabía. */
  chars: number;
  /** Viaja recortado: pasaba el tope, o el usuario eligió solo el comienzo. */
  truncated?: boolean;
  /** No cabía en la ventana: viaja un resumen hecho por partes. */
  summary?: boolean;
}

export type ChatMessage =
  | {role: 'system'; content: string}
  | (InTurn & {
      role: 'user';
      content: string;
      /**
       * Imágenes adjuntas, como rutas de archivo. Solo las lee un motor con
       * `acceptsImages`; los demás las ignoran.
       */
      images?: string[];
      /** Documentos adjuntos: su texto va delante del mensaje al viajar. */
      files?: FileRef[];
    })
  | (InTurn & {
      role: 'assistant';
      /** null cuando el turno fue solo llamadas a herramientas. */
      content: string | null;
      tool_calls?: ToolCall[];
      /**
       * Lo que el proveedor pida que se le devuelva tal cual en el turno
       * siguiente. Opaco a propósito: se reenvía sin interpretarlo.
       */
      extra?: Record<string, unknown>;
    })
  | (InTurn & {role: 'tool'; content: string; tool_call_id: string});

/* ─── Petición y respuesta ─── */

export interface ChatRequest {
  messages: ChatMessage[];
  temperature: number;
  /**
   * Pedir razonamiento al modelo. Solo lo honra un motor que sepa pedirlo de
   * una forma estándar: la plantilla del .gguf sí, un proveedor remoto no.
   */
  enableThinking?: boolean;
  tools?: ToolDefinition[];
  tool_choice?: ToolChoice;
  parallel_tool_calls?: boolean;
  /**
   * Gramática GBNF que restringe lo que puede escribir el modelo. Solo la
   * honra llama.rn; LiteRT y los remotos la ignoran, y quien la pida tiene
   * que validar la respuesta igual.
   */
  grammar?: string;
  /** Tope de tokens de salida. Solo en llama.rn; sin él, sin tope. */
  maxTokens?: number;
  /**
   * Cuántos caracteres del mensaje de sistema, desde el principio, no cambian
   * de un día a otro. Lo usa llama.rn para guardarlos leídos.
   */
  fixedSystem?: number;
  /** El id de la conversación, para guardarla leída. Solo en `prepare`. */
  chat?: string;
}

/**
 * Lo que llega mientras el modelo escribe.
 *
 * Ojo a la asimetría, que es deliberada: `content` es un DELTA —el texto
 * nuevo desde el aviso anterior— y `reasoningSoFar` es el razonamiento
 * ENTERO hasta ahora. Es lo que consume la UI en cada caso, y confundirlos
 * duplica la respuesta en pantalla.
 */
export interface ChatDelta {
  content?: string;
  reasoningSoFar?: string;
}

/**
 * 'eos'         terminó de hablar
 * 'contextFull' se agotó la ventana a mitad de frase
 * 'word'        chocó con una stop word
 * 'limit'       agotó n_predict (no debería ocurrir con -1), o el tope de
 *               salida que imponga un proveedor remoto
 * 'toolCalls'   paró para que se ejecuten herramientas
 * 'filtered'    el proveedor cortó la respuesta por su filtro de contenido
 * 'stopped'     el usuario pulsó detener
 */
export type StopReason =
  | 'eos'
  | 'contextFull'
  | 'word'
  | 'limit'
  | 'toolCalls'
  | 'filtered'
  | 'stopped';

export interface ChatResult {
  /** Texto final de la respuesta, sin razonamiento ni llamadas. */
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  /**
   * La generación se cortó desde fuera. El motor no sabe quién la cortó
   * —el usuario o una búsqueda—, así que traducirlo a 'stopped' es cosa del
   * turno.
   */
  interrupted: boolean;
  /** Por qué paró el modelo, sin contar las interrupciones. */
  stopReason: Exclude<StopReason, 'stopped'>;
  /** Ocupación de la ventana tras esta completion, si el motor la sabe. */
  contextTokens: number;
  /**
   * Tokens según quien los contó. Ausente si el motor no lo sabe: un
   * proveedor que no informa no es lo mismo que uno que dice cero, y la UI
   * debe callarse antes que inventar la cifra.
   */
  usage?: {promptTokens: number; completionTokens: number};
  timing: {
    tokensPerSecond: number;
    msPerToken: number;
    /** Lo más cercano a time-to-first-token que sepa medir el motor. */
    promptMs: number;
    tokensPredicted: number;
    /**
     * Tokens del prompt que el motor leyó en este turno, sin los que ya tenía
     * en caché, y a qué velocidad. Ausentes si el motor no lo sabe: en
     * remoto la espera incluye la red y no es una lectura.
     */
    promptTokens?: number;
    promptPerSecond?: number;
  };
}

/* ─── Motor ─── */

/**
 * Un motor completa un historial y nada más. El turno —el interceptor de
 * [BUSCAR:], la ventana deslizante, la persistencia— vive fuera, así que es
 * el mismo sea cual sea el motor que responda.
 */
export interface ChatEngine {
  readonly kind: 'local' | 'remote';
  /** Si entiende imágenes en los mensajes del usuario. */
  readonly acceptsImages?: boolean;
  complete(
    request: ChatRequest,
    onDelta: (delta: ChatDelta) => void,
  ): Promise<ChatResult>;
  /**
   * Pide que la completion en curso termine. No rechaza la promesa de
   * `complete`: la hace resolver con `interrupted: true`.
   */
  stop(): Promise<void>;
  /** Se resuelve cuando no queda ninguna completion en vuelo. */
  whenIdle(): Promise<void>;
  /**
   * Lee de antemano lo que irá delante del próximo mensaje del usuario. Un
   * mensaje que llega entretanto espera lo que falte. Nunca lanza.
   *
   * Con `opening` (se abrió un chat) la conversación se recupera si está
   * guardada; si no, se lee cuando lleva unos segundos abierta.
   */
  prepare?(request: ChatRequest, opening?: boolean): Promise<void>;
  release(): Promise<void>;
}
