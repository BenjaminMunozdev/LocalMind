/**
 * Guardar una tabla, una respuesta o conversaciones exportadas donde el usuario elija: se escribe en la
 * caché, se abre el «guardar como» de Android (que copia el archivo al
 * lugar elegido) y se borra la copia de la caché.
 */

import {errorCodes, isErrorWithCode, saveDocuments} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {tablesIn, toDocx} from './docx';
import {titleSlug} from './request';
import {toCsv, toXlsx, type PlainTable} from './table';
import {toBase64} from './zip';
import {tr} from '../i18n';

const fs = ReactNativeBlobUtil.fs;
const EXPORT_DIR = `${fs.dirs.CacheDir}/exports`;

export type ExportFormat = 'xlsx' | 'csv' | 'docx' | 'json';
export type SaveResult = 'saved' | 'cancelled' | 'failed';

const MIME: Record<ExportFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  json: 'application/json',
};

/** «tabla-2026-12-20-2215.xlsx»: el nombre que propone el diálogo. */
export function exportFileName(format: ExportFormat, now: Date, prefix = tr('exportar.tabla')): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}`;
  return `${prefix}-${stamp}.${format}`;
}

export function saveTable(table: PlainTable, format: 'xlsx' | 'csv'): Promise<SaveResult> {
  return saveFile(
    exportFileName(format, new Date()),
    format,
    () => (format === 'xlsx' ? toXlsx(table) : toCsv(table)),
    `${table.rows.length} filas`,
  );
}

/**
 * Una respuesta entera: .docx con su texto, o .xlsx con todas sus tablas
 * (una hoja por tabla).
 */
/** Con título, el archivo se llama como él; sin título, por la fecha. Sin extensión. */
export function answerName(text: string, now = new Date()): string {
  return titleSlug(text) ?? exportFileName('docx', now, tr('exportar.respuesta')).replace(/\.docx$/, '');
}

export function saveAnswer(text: string, format: 'docx' | 'xlsx'): Promise<SaveResult> {
  const tables = format === 'xlsx' ? tablesIn(text) : [];
  return saveFile(
    `${answerName(text)}.${format}`,
    format,
    () => (format === 'docx' ? toDocx(text) : toXlsx(tables)),
    format === 'docx' ? `${text.length} car.` : `${tables.length} tablas`,
  );
}

/** Conversaciones exportadas (ver chats/transfer). */
export function saveChats(json: string, count: number): Promise<SaveResult> {
  return saveFile(
    exportFileName('json', new Date(), tr('exportar.conversaciones')),
    'json',
    () => json,
    `${count} conversaciones`,
  );
}

/** Escribe en la caché, abre el «guardar como» y borra la copia. */
async function saveFile(
  fileName: string,
  format: ExportFormat,
  build: () => Uint8Array | string,
  detail: string,
): Promise<SaveResult> {
  const path = `${EXPORT_DIR}/${fileName}`;
  try {
    await fs.mkdir(EXPORT_DIR).catch(() => {});
    const content = build();
    if (typeof content === 'string') {
      await fs.writeFile(path, content, 'utf8');
    } else {
      await fs.writeFile(path, toBase64(content), 'base64');
    }
  } catch (e) {
    console.warn(`[exportar] no se pudo escribir ${fileName}: ${String(e)}`);
    return 'failed';
  }
  try {
    const [result] = await saveDocuments({
      sourceUris: [`file://${path}`],
      mimeType: MIME[format],
      fileName,
    });
    if (result?.error) {
      console.warn(`[exportar] ${fileName}: ${result.error}`);
      return 'failed';
    }
    console.info(`[exportar] ${format} guardado · ${detail}`);
    return 'saved';
  } catch (e) {
    // Cerrar el diálogo sin guardar no es un error.
    if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) {
      return 'cancelled';
    }
    console.warn(`[exportar] ${fileName}: ${String(e)}`);
    return 'failed';
  } finally {
    fs.unlink(path).catch(() => {});
  }
}
