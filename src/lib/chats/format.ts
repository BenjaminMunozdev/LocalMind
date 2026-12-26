/**
 * chats/format
 *
 * Cómo se guarda una conversación: sus tipos, sus topes y su validación, y
 * el índice que resume el historial sin abrir cada una. No abre el almacén:
 * lo que necesita lo recibe.
 */

import type {ChatMessage, FileRef} from '../chat/types';
import type {GenerationStats} from '../turn/stats';
import {KEYS, type Store} from '../storage/kv';
import {tr} from '../i18n';

/**
 * Tope híbrido por conversación: se descartan los bloques más antiguos hasta
 * cumplir ambos.
 */
export const MAX_BLOCKS = 200;
export const MAX_STATE_BYTES = 256 * 1024;

/**
 * Topes del historial completo. MMKV mapea el archivo entero en memoria, así
 * que el presupuesto global manda: en la práctica muerde antes que el número
 * de conversaciones. Al descartar se lleva la cuenta para poder decirlo en la
 * pantalla en vez de perderlas en silencio.
 */
export const MAX_SESSIONS = 100;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
/** Corte del título derivado del primer turno del usuario. */
export const MAX_TITLE_CHARS = 60;

/* ─── Tipos persistidos ─── */

export interface StoredBlock {
  id: string;
  kind: 'user' | 'text' | 'system' | 'reasoning';
  text: string;
  /** Imágenes que el usuario adjuntó a su mensaje (rutas de archivo). */
  images?: string[];
  /** Documentos que el usuario adjuntó: la tarjeta y la ruta de su texto. */
  files?: FileRef[];
  level?: 'info' | 'error' | 'success';
  /**
   * El turno quedó a medias: el sistema mató el proceso mientras el modelo
   * escribía. Se conserva lo que llegó a generarse y se marca, porque no es
   * una respuesta cerrada y no vuelve al contexto del modelo.
   */
  partial?: boolean;
  /**
   * Lectura y escritura del turno que produjo esta respuesta. Cada una
   * guarda las suyas: la conversación queda con su historial de velocidades.
   * Las guardadas antes de esto no las tienen.
   */
  stats?: GenerationStats;
  /**
   * Resultados de búsqueda que el modelo tuvo delante para esta respuesta:
   * sirven para comprobar de dónde sacó los datos.
   */
  sources?: {title: string; url: string}[];
  /**
   * El modelo que dio esta respuesta leía imágenes: su archivo. Las
   * respuestas guardadas antes de esto no lo tienen.
   */
  imagesModel?: string;
  /** Aviso de carga: la píldora con el modelo, el motor y el dispositivo. */
  loaded?: {model: string; engine: 'LiteRT' | 'llama.cpp'; device: 'gpu' | 'cpu'};
  /** Lo que falló al cargar, una línea cada cosa, bajo la píldora. */
  notes?: string[];
  /**
   * Aviso de un cambio de modelo (carga reducida, poca memoria, modelo
   * remoto). Al editar o regenerar, lo que venía después se borra, salvo
   * estos avisos y la píldora de carga: siguen diciendo qué modelo hay.
   */
  model?: boolean;
}

/**
 * El contexto del LLM tal como se guarda: el mismo contrato que usan los
 * motores, herramientas incluidas, para que el modo agéntico no obligue a
 * migrar el historial.
 */
export type StoredMessage = ChatMessage;

export interface ChatState {
  blocks: StoredBlock[];
  messages: StoredMessage[];
}

/**
 * Proveedor de un modelo remoto, tal como se llamaba al hablar con él. Se
 * copia el nombre a propósito: si luego se renombra o se borra, el historial
 * sigue diciendo la verdad sobre adónde fue la conversación.
 */
export interface ProviderTag {
  id: string;
  name: string;
}

/**
 * Con qué motor y en qué acelerador corrió un modelo local. Se guarda con la
 * conversación: el mismo modelo en otro motor o en CPU no responde igual.
 */
export interface EngineTag {
  runtime: 'llama' | 'litert';
  backend: 'gpu' | 'cpu';
}

/** Lo que el índice sabe de una conversación sin abrirla. */
export interface SessionMeta {
  id: string;
  /** Derivado del primer turno del usuario; nunca lo escribe el usuario. */
  title: string;
  updatedAt: number;
  blocks: number;
  bytes: number;
  /**
   * Modelo con el que se habló por última vez, si se sabe: el nombre del
   * .gguf o el id del modelo remoto.
   */
  model: string | null;
  /** Presente solo si ese modelo era remoto. */
  provider?: ProviderTag;
  /** Presente solo si ese modelo era local. */
  engine?: EngineTag;
  /**
   * Algún turno de esta conversación salió del dispositivo. No vuelve a
   * false: basta un turno remoto para que el historial entero se haya enviado.
   */
  leftDevice?: boolean;
  /** Marcada como favorita: sale arriba y el tope del historial no la borra. */
  favorite?: boolean;
}

/** Cómo se describe el modelo de una conversación al guardarla. */
export interface SessionOrigin {
  provider?: ProviderTag | null;
  engine?: EngineTag | null;
  leftDevice?: boolean;
}

export interface ChatIndex {
  /** Más reciente primero. */
  sessions: SessionMeta[];
  /** Conversaciones descartadas por tope desde que se instaló la app. */
  dropped: number;
  droppedAt: number | null;
}

/**
 * La conversación terminó cortada: el sistema mató la app mientras el modelo
 * escribía y lo último guardado es ese turno a medias.
 */
export function endsCut(blocks: readonly StoredBlock[]): boolean {
  return blocks[blocks.length - 1]?.partial === true;
}

/** Rutas de las imágenes adjuntas en estos bloques. */
export function imagesOf(blocks: readonly StoredBlock[]): string[] {
  // También los textos de los documentos: se limpian por el mismo camino.
  return blocks.flatMap(b => [...(b.images ?? []), ...(b.files?.map(f => f.path) ?? [])]);
}

/* ─── Validación ─── */

export function isStoredBlock(value: unknown): value is StoredBlock {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const b = value as Record<string, unknown>;
  if (typeof b.id !== 'string' || typeof b.text !== 'string') {
    return false;
  }
  if (
    b.kind !== 'user' &&
    b.kind !== 'text' &&
    b.kind !== 'system' &&
    b.kind !== 'reasoning'
  ) {
    return false;
  }
  if (b.kind === 'system') {
    // El renderizador de bloques de sistema indexa por `level`.
    return b.level === 'info' || b.level === 'error' || b.level === 'success';
  }
  return true;
}

function isToolCall(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const c = value as Record<string, unknown>;
  const fn = c.function as Record<string, unknown> | undefined;
  return (
    typeof c.id === 'string' &&
    c.type === 'function' &&
    typeof fn === 'object' &&
    fn !== null &&
    typeof fn.name === 'string' &&
    typeof fn.arguments === 'string'
  );
}

export function isStoredMessage(value: unknown): value is StoredMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  if (m.turn !== undefined && typeof m.turn !== 'string') {
    return false;
  }
  switch (m.role) {
    case 'system':
    case 'user':
      return typeof m.content === 'string';
    case 'assistant':
      // Un turno de solo llamadas a herramientas no tiene texto.
      return (
        (typeof m.content === 'string' || m.content === null) &&
        (m.tool_calls === undefined ||
          (Array.isArray(m.tool_calls) && m.tool_calls.every(isToolCall))) &&
        (m.extra === undefined ||
          (typeof m.extra === 'object' && m.extra !== null))
      );
    case 'tool':
      return typeof m.content === 'string' && typeof m.tool_call_id === 'string';
    default:
      return false;
  }
}

/* ─── Tope ─── */

/** Longitud en bytes UTF-8, sin depender de Buffer/TextEncoder. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4; // par surrogate: se consume también la unidad siguiente
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Recorta por número de bloques y luego por bytes, descartando siempre los
 * más antiguos. El descarte por bytes va en lotes proporcionales al exceso
 * para converger en pocas iteraciones en vez de reserializar 200 veces.
 *
 * Si un único bloque ya supera el tope se guarda igualmente: perder el turno
 * entero sería peor que exceder el presupuesto.
 */
export function trimToBudget(state: ChatState): {json: string; blocks: StoredBlock[]} {
  let blocks =
    state.blocks.length > MAX_BLOCKS
      ? state.blocks.slice(-MAX_BLOCKS)
      : state.blocks;

  let json = JSON.stringify({blocks, messages: state.messages});
  let bytes = utf8Length(json);

  while (bytes > MAX_STATE_BYTES && blocks.length > 1) {
    const perBlock = Math.max(1, Math.floor(bytes / blocks.length));
    const drop = Math.max(
      1,
      Math.min(blocks.length - 1, Math.ceil((bytes - MAX_STATE_BYTES) / perBlock)),
    );
    blocks = blocks.slice(drop);
    json = JSON.stringify({blocks, messages: state.messages});
    bytes = utf8Length(json);
  }

  return {json, blocks};
}

/* ─── Chat ─── */

/** Id opaco y ordenable: instante en base 36 más cuatro caracteres al azar. */
export function newSessionId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/* ─── Título ─── */

/** Minúsculas, sin tildes y sin lo que no sea letra o número: «¿Qué» → «que». */
function bare(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-zñ0-9]/g, '');
}

/** Saludos que se quitan del principio de un título. */
const GREETING = new Set([
  'hola', 'holi', 'holis', 'holaa', 'ola', 'wenas', 'buenas', 'buenos', 'buen',
  'dia', 'dias', 'tardes', 'noches', 'hey', 'ey', 'oye', 'hi', 'hello',
  'saludos',
]);

/**
 * Lo que puede llenar un mensaje sin decir de qué va la conversación: los
 * saludos y las muletillas de cortesía. Un mensaje hecho solo de esto no da
 * título («hola», «hola, ¿cómo estás?», «buenas tardes, gracias»).
 */
const FILLER = new Set([
  ...GREETING,
  'que', 'tal', 'como', 'estas', 'esta', 'va', 'todo', 'bien', 'y', 'tu',
  'usted', 'gracias', 'ok', 'okay', 'oki', 'vale', 'genial', 'perfecto',
  'muy', 'amigo', 'amiga',
]);

/** Un par de cortesía que se quita detrás del saludo: «hola, ¿qué tal?». */
const COURTESY: ReadonlyArray<readonly [string, string]> = [
  ['que', 'tal'],
  ['como', 'estas'],
  ['como', 'esta'],
  ['como', 'va'],
];

/**
 * El mensaje sin el saludo del principio (con mayúscula inicial, porque
 * empieza a mitad de frase); null si no dice nada más que saludos y
 * cortesías.
 */
function meaningful(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const tokens = [...flat.matchAll(/\S+/g)].map(m => ({
    at: m.index ?? 0,
    raw: m[0],
    word: bare(m[0]),
  }));
  if (tokens.every(t => t.word === '' || FILLER.has(t.word))) {
    return null;
  }
  let i = 0;
  while (i < tokens.length && (tokens[i].word === '' || GREETING.has(tokens[i].word))) {
    i++;
  }
  // «¿qué tal?» solo se quita detrás de un saludo y si cierra con signo:
  // «hola, ¿qué tal te fue?» no es una cortesía.
  if (i > 0 && i + 1 < tokens.length) {
    const [a, b] = [tokens[i], tokens[i + 1]];
    if (
      COURTESY.some(([x, y]) => a.word === x && b.word === y) &&
      /[?!,.]$/.test(b.raw)
    ) {
      i += 2;
    }
  }
  if (i === 0) {
    // Sin saludo, el mensaje va tal cual, con las mayúsculas que traiga.
    return flat;
  }
  const rest = i < tokens.length ? flat.slice(tokens[i].at) : '';
  // Signos sueltos que quedaron del saludo («hola , ¿…»).
  const clean = rest.replace(/^[,.;:!¡\-–—\s]+/, '');
  if (!clean) {
    return null;
  }
  // Lo que queda empezaba a mitad de frase: mayúscula en la primera letra,
  // aunque vaya detrás de «¿» o «¡».
  return clean.replace(/\p{L}/u, c => c.toUpperCase());
}

function clip(flat: string): string {
  if (flat.length <= MAX_TITLE_CHARS) {
    return flat;
  }
  const cut = flat.slice(0, MAX_TITLE_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${space > MAX_TITLE_CHARS / 2 ? cut.slice(0, space) : cut}…`;
}

/**
 * Título derivado de los mensajes del usuario. No lo escribe nadie a mano.
 *
 * Sale del primer mensaje que diga algo, sin el saludo del principio: casi
 * todas las conversaciones empiezan con «hola», y así el historial no es una
 * lista de «Hola». Como se recalcula en cada guardado, una que empieza con un
 * saludo toma título en cuanto llega el segundo mensaje. Si ninguno dice más
 * que saludos, queda el primero tal cual.
 */
export function titleOf(blocks: StoredBlock[]): string {
  const users = blocks.filter(b => b.kind === 'user');
  for (const b of users) {
    const title = meaningful(b.text ?? '');
    if (title) {
      return clip(title);
    }
  }
  const first = users[0] ?? blocks[0];
  const flat = (first?.text ?? '').replace(/\s+/g, ' ').trim();
  return flat ? clip(flat) : tr('historial.sin_titulo');
}

function isProviderTag(value: unknown): value is ProviderTag {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const t = value as Record<string, unknown>;
  return typeof t.id === 'string' && typeof t.name === 'string';
}

function isEngineTag(value: unknown): value is EngineTag {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const t = value as Record<string, unknown>;
  return (
    (t.runtime === 'llama' || t.runtime === 'litert') &&
    (t.backend === 'gpu' || t.backend === 'cpu')
  );
}

function isSessionMeta(value: unknown): value is SessionMeta {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === 'string' &&
    typeof m.title === 'string' &&
    typeof m.updatedAt === 'number' &&
    typeof m.blocks === 'number' &&
    typeof m.bytes === 'number' &&
    (typeof m.model === 'string' || m.model === null)
  );
}

/**
 * Los campos opcionales se validan aparte: uno malformado se descarta sin
 * tirar la conversación entera. `leftDevice` solo cuenta si es true: lo que
 * no se sabe no se puede afirmar.
 */
function cleanMeta(meta: SessionMeta): SessionMeta {
  const {provider, engine, leftDevice, favorite, ...rest} = meta;
  return {
    ...rest,
    ...(isProviderTag(provider)
      ? {provider: {id: provider.id, name: provider.name}}
      : {}),
    ...(isEngineTag(engine)
      ? {engine: {runtime: engine.runtime, backend: engine.backend}}
      : {}),
    ...(leftDevice === true ? {leftDevice: true} : {}),
    ...(favorite === true ? {favorite: true} : {}),
  };
}

export const EMPTY_INDEX: ChatIndex = {sessions: [], dropped: 0, droppedAt: null};

export function readIndex(s: Store): ChatIndex {
  try {
    const raw = s.getString(KEYS.chatIndex);
    if (!raw) {
      return {...EMPTY_INDEX};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return {...EMPTY_INDEX};
    }
    const {sessions, dropped, droppedAt} = parsed as Record<string, unknown>;
    return {
      sessions: Array.isArray(sessions)
        ? sessions.filter(isSessionMeta).map(cleanMeta)
        : [],
      dropped: typeof dropped === 'number' ? dropped : 0,
      droppedAt: typeof droppedAt === 'number' ? droppedAt : null,
    };
  } catch {
    return {...EMPTY_INDEX};
  }
}

export function writeIndex(s: Store, index: ChatIndex): void {
  // Más reciente primero: es el orden en el que se lee la pantalla.
  const sessions = [...index.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  s.set(KEYS.chatIndex, JSON.stringify({...index, sessions}));
}

/**
 * Aplica los topes del historial, descartando siempre la más antigua y nunca
 * la abierta. Devuelve el índice ya recortado, con la cuenta de descartes al
 * día para que la pantalla pueda decirlo.
 */
export function enforceBudget(s: Store, index: ChatIndex, keepId: string): ChatIndex {
  const sessions = [...index.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  let dropped = index.dropped;
  let droppedAt = index.droppedAt;
  const total = () => sessions.reduce((sum, m) => sum + m.bytes, 0);

  while (sessions.length > MAX_SESSIONS || total() > MAX_TOTAL_BYTES) {
    let victim = -1;
    for (let i = sessions.length - 1; i >= 0; i--) {
      // Las favoritas no se descartan nunca, aunque el historial pase el tope.
      if (sessions[i].id !== keepId && !sessions[i].favorite) {
        victim = i;
        break;
      }
    }
    if (victim === -1) {
      // Solo quedan la abierta y las favoritas: el tope por conversación las
      // acota a cada una.
      break;
    }
    const [gone] = sessions.splice(victim, 1);
    s.remove(KEYS.chatSession + gone.id);
    dropped += 1;
    droppedAt = Date.now();
  }

  return {sessions, dropped, droppedAt};
}
