/**
 * logFile
 *
 * Copia a un archivo .md del teléfono los registros de la app: las líneas con
 * etiqueta ([memoria], [busqueda], [modelo], [turno]…) y todo aviso o error.
 * Sirve para revisar una prueba hecha lejos del PC, sin logcat grabando. Se
 * lee después por adb:
 *
 *   adb pull /sdcard/Android/data/com.localmind/files/LocalMind-registro.md
 *
 * Va en la carpeta externa de la app: no pide permisos, adb la lee sin root
 * y se borra al desinstalar. Al pasar de 4 MB, el archivo se guarda como
 * «-anterior» y empieza uno nuevo.
 */

import {AppState} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import DeviceInfo from 'react-native-device-info';
import {readLastExit, type LastExit} from './lifecycle/exitReason';
import {addLogLine} from './logBuffer';

export const LOG_FILE_NAME = 'LocalMind-registro.md';
const PREVIOUS_FILE_NAME = 'LocalMind-registro-anterior.md';
const MAX_BYTES = 4 * 1024 * 1024;
const FLUSH_MS = 2000;
/** Si el archivo no se puede escribir, no se acumula sin fin en memoria. */
const MAX_PENDING = 500;
const MAX_LINE_CHARS = 2000;

type Level = 'log' | 'info' | 'warn' | 'error';

const pad = (n: number) => String(n).padStart(2, '0');

export function clock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function stringify(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * La línea para el archivo, o null si no va. Van las etiquetadas y todos los
 * avisos y errores; el resto de console.log es ruido de librerías.
 */
export function formatLine(level: Level, args: unknown[], now: Date): string | null {
  const text = args.map(stringify).join(' ');
  const tagged = text.startsWith('[');
  if (!tagged && level !== 'warn' && level !== 'error') {
    return null;
  }
  const mark = level === 'warn' ? 'AVISO ' : level === 'error' ? 'ERROR ' : '';
  const flat = text.replace(/\s*\n\s*/g, ' ⏎ ').slice(0, MAX_LINE_CHARS);
  return `- ${clock(now)} ${mark}${flat}`;
}

/** ApplicationExitInfo.REASON_*, los que se ven en la práctica. */
const EXIT_REASONS: Record<number, string> = {
  1: 'la app terminó sola',
  2: 'señal',
  3: 'memoria (lmkd)',
  4: 'cierre por error',
  5: 'cierre por error nativo',
  6: 'ANR (no respondía)',
  10: 'el usuario la cerró',
  11: 'el usuario la detuvo',
  13: 'otro',
  16: 'actualización de la app',
};

export function exitLine(exit: LastExit | null): string {
  if (!exit) {
    return '[arranque] salida anterior: sin registro';
  }
  const reason = EXIT_REASONS[exit.reason] ?? `motivo ${exit.reason}`;
  const when = exit.timestamp > 0 ? ` a las ${clock(new Date(exit.timestamp))}` : '';
  const signal = exit.reason === 2 ? ` ${exit.status}` : '';
  return (
    `[arranque] salida anterior: ${reason}${signal}${when}, ` +
    `importancia ${exit.importance}`
  );
}

let installed = false;

/** Se llama una vez, al arrancar (index.js). */
export function installLogFile(): void {
  if (installed) {
    return;
  }
  installed = true;
  const fs = ReactNativeBlobUtil.fs;
  let path: string | null = null;
  let pending: string[] = [];
  let writing = false;

  const flush = async () => {
    if (!path || writing || pending.length === 0) {
      return;
    }
    writing = true;
    const chunk = pending.join('\n') + '\n';
    pending = [];
    try {
      await fs.appendFile(path, chunk, 'utf8');
    } catch {
      // Sin archivo no hay registro; la app sigue igual.
    } finally {
      writing = false;
    }
  };

  const push = (line: string) => {
    addLogLine(line);
    pending.push(line);
    if (pending.length > MAX_PENDING) {
      pending.splice(0, pending.length - MAX_PENDING);
    }
  };

  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      try {
        const line = formatLine(level, args, new Date());
        if (line) {
          push(line);
        }
      } catch {
        // El registro nunca debe romper un console.*.
      }
    };
  }

  // Un error que tumba el JS se anota y se escribe antes de seguir.
  const errorUtils = (global as any).ErrorUtils;
  const previous = errorUtils?.getGlobalHandler?.();
  errorUtils?.setGlobalHandler?.((error: unknown, isFatal?: boolean) => {
    push(`- ${clock(new Date())} ERROR ${isFatal ? 'fatal ' : ''}${stringify(error)}`);
    flush().finally(() => previous?.(error, isFatal));
  });

  // Al salir el sistema puede matar el proceso: lo pendiente se escribe ya.
  AppState.addEventListener('change', state => {
    push(`- ${clock(new Date())} [app] ${state === 'active' ? 'primer plano' : state}`);
    flush();
  });
  setInterval(flush, FLUSH_MS);

  (async () => {
    try {
      const dir = `${await ReactNativeBlobUtil.android.getSDCardApplicationDir()}/files`;
      if (!(await fs.exists(dir))) {
        await fs.mkdir(dir);
      }
      const target = `${dir}/${LOG_FILE_NAME}`;
      if (await fs.exists(target)) {
        const size = Number((await fs.stat(target)).size) || 0;
        if (size > MAX_BYTES) {
          const previousFile = `${dir}/${PREVIOUS_FILE_NAME}`;
          if (await fs.exists(previousFile)) {
            await fs.unlink(previousFile);
          }
          await fs.mv(target, previousFile);
        }
      }
      const now = new Date();
      const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      pending.unshift(
        `\n## ${date} ${clock(now)} · arranque · LocalMind ${DeviceInfo.getVersion()} · ` +
          `${DeviceInfo.getModel()}\n`,
      );
      path = target;
      console.info(exitLine(await readLastExit()));
      await flush();
    } catch {
      // Sin carpeta externa no hay registro.
    }
  })();
}
