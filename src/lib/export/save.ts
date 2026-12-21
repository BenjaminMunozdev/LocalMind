/**
 * Guardar una tabla exportada donde el usuario elija: se escribe en la
 * caché, se abre el «guardar como» de Android (que copia el archivo al
 * lugar elegido) y se borra la copia de la caché.
 */

import {errorCodes, isErrorWithCode, saveDocuments} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {toCsv, toXlsx, type PlainTable} from './table';
import {toBase64} from './zip';

const fs = ReactNativeBlobUtil.fs;
const EXPORT_DIR = `${fs.dirs.CacheDir}/exports`;

export type ExportFormat = 'xlsx' | 'csv';
export type SaveResult = 'saved' | 'cancelled' | 'failed';

const MIME: Record<ExportFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

/** «tabla-2026-12-20-2215.xlsx»: el nombre que propone el diálogo. */
export function exportFileName(format: ExportFormat, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}`;
  return `tabla-${stamp}.${format}`;
}

export async function saveTable(table: PlainTable, format: ExportFormat): Promise<SaveResult> {
  const fileName = exportFileName(format, new Date());
  const path = `${EXPORT_DIR}/${fileName}`;
  try {
    await fs.mkdir(EXPORT_DIR).catch(() => {});
    if (format === 'xlsx') {
      await fs.writeFile(path, toBase64(toXlsx(table)), 'base64');
    } else {
      await fs.writeFile(path, toCsv(table), 'utf8');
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
    console.info(`[exportar] ${format} guardado · ${table.rows.length} filas`);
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
