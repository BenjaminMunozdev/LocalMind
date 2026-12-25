/**
 * logBuffer
 *
 * Las últimas líneas del registro, en memoria, para la pantalla «registro».
 * Las llena logFile con las mismas líneas que escribe al archivo. Al cerrar
 * la app se pierden: el archivo .md las conserva.
 */

export const MAX_RECENT = 300;

export interface LogEntry {
  id: number;
  /** "09:05:07". */
  time: string;
  /** "busqueda" de "[busqueda] …", o null si la línea no lleva etiqueta. */
  tag: string | null;
  level: 'aviso' | 'error' | null;
  /** El texto sin la hora, la marca de nivel ni la etiqueta. */
  text: string;
}

export type LogFilter =
  | 'todo'
  | 'busqueda'
  | 'modelo'
  | 'proveedor'
  | 'turno'
  | 'memoria'
  | 'errores';

/** Ruido de diagnóstico: está en el archivo, pero no le dice nada al usuario. */
const HIDDEN = new Set(['historial', 'memoria-diag', 'bench', 'app']);

const LINE = /^- (\d\d:\d\d:\d\d) (?:(AVISO|ERROR) )?(?:\[([a-z-]+)\] ?)?([\s\S]*)$/;

/** Una línea de logFile ("- 09:05:07 AVISO [turno] …") en sus partes. */
export function parseLine(line: string, id: number): LogEntry | null {
  const m = LINE.exec(line);
  if (!m) {
    return null;
  }
  return {
    id,
    time: m[1],
    tag: m[3] ?? null,
    level: m[2] === 'AVISO' ? 'aviso' : m[2] === 'ERROR' ? 'error' : null,
    text: m[4],
  };
}

let entries: readonly LogEntry[] = [];
let nextId = 0;
const listeners = new Set<() => void>();

export function addLogLine(line: string): void {
  const entry = parseLine(line, nextId);
  if (!entry) {
    return;
  }
  nextId++;
  entries = [...entries.slice(-(MAX_RECENT - 1)), entry];
  listeners.forEach(fn => fn());
}

/** De la más vieja a la más nueva. La referencia cambia con cada línea. */
export function recentLog(): readonly LogEntry[] {
  return entries;
}

export function subscribeLog(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function filterLog(list: readonly LogEntry[], filter: LogFilter): LogEntry[] {
  return list.filter(e => {
    if (filter === 'errores') {
      return e.level !== null;
    }
    if (filter === 'todo') {
      return e.tag === null || !HIDDEN.has(e.tag);
    }
    return e.tag === filter;
  });
}

/** Para copiar: en orden, una por línea. */
export function logText(list: readonly LogEntry[]): string {
  return list
    .map(e => {
      const mark = e.level ? `${e.level} ` : '';
      const tag = e.tag ? `[${e.tag}] ` : '';
      return `${e.time} ${mark}${tag}${e.text}`;
    })
    .join('\n');
}

/** Solo para las pruebas. */
export function clearLog(): void {
  entries = [];
  listeners.forEach(fn => fn());
}
