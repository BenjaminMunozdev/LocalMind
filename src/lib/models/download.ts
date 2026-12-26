/**
 * models/download
 *
 * Bajar un modelo de Hugging Face con el gestor de descargas de Android y
 * dejarlo en MODELS_DIR, donde lo encuentra la lista de instalados. Las
 * descargas en curso se guardan: si terminan con la app cerrada, se instalan
 * la próxima vez que se mira la lista (`checkDownloads`).
 */

import {NativeModules} from 'react-native';
import {readSecret} from '../secrets';
import {loadDownloads, saveDownloads, type PendingDownload} from '../storage';
import {fs, MODELS_DIR, modelFileName} from './files';
import {baseName, fileUrl, HF_TOKEN_SECRET, type HfFile} from './hf';
import {tr} from '../i18n';

interface NativeDownloads {
  enqueue(url: string, fileName: string, title: string, token: string | null): Promise<string>;
  probe(url: string, token: string | null): Promise<number>;
  query(id: string): Promise<{status: string; bytes?: number; total?: number; reason?: number}>;
  cancel(id: string): Promise<boolean>;
  isMetered(): Promise<boolean>;
}

type QueryResult = Awaited<ReturnType<NativeDownloads['query']>>;

const native: NativeDownloads | undefined = NativeModules.LocalMindDownloads;

export type DownloadState = PendingDownload & {
  status: 'pending' | 'running' | 'paused' | 'installing' | 'installed' | 'failed';
  bytes: number;
  /** Por qué falló o está en pausa, para mostrar. */
  note?: string;
};

/** Donde lo deja Android: Android/data/com.localmind/files/Download. */
function downloadedPath(fileName: string): string {
  return `${fs.dirs.DownloadDir}/${fileName}`;
}

/** Si la red de ahora son datos móviles. Sin saberlo, true: mejor preguntar de más. */
export async function onMeteredNetwork(): Promise<boolean> {
  return native ? native.isMetered().catch(() => true) : true;
}

/** Bytes libres en el almacenamiento interno, o null si no se pudo leer. */
export async function freeBytes(): Promise<number | null> {
  try {
    const df = (await fs.df()) as {internal_free?: string | number};
    const free = Number(df.internal_free);
    return Number.isFinite(free) ? free : null;
  } catch {
    return null;
  }
}

/** El token guardado, o null. Se lee justo antes de usarlo (ver lib/secrets). */
async function hfToken(): Promise<string | null> {
  const read = await readSecret(HF_TOKEN_SECRET);
  return read.state === 'ok' ? read.value : null;
}

export type Access = 'ok' | 'no-token' | 'bad-token' | 'not-accepted' | 'unknown';

/**
 * Si un modelo con licencia se puede bajar con el token guardado. 'unknown'
 * (sin red, otra respuesta) deja intentar: la descarga dirá lo que pase.
 */
export async function checkAccess(repo: string, file: HfFile): Promise<Access> {
  const token = await hfToken();
  if (!token) {
    return 'no-token';
  }
  if (!native) {
    return 'unknown';
  }
  const code = await native.probe(fileUrl(repo, file.path), token).catch(() => 0);
  console.info(`[descarga] acceso a ${repo} · HTTP ${code}`);
  return code >= 200 && code < 400
    ? 'ok'
    : code === 401
    ? 'bad-token'
    : code === 403
    ? 'not-accepted'
    : 'unknown';
}

export async function startDownload(
  repo: string,
  file: HfFile,
  gated = false,
): Promise<PendingDownload> {
  if (!native) {
    throw new Error(tr('descarga.las_descargas_no_estan_disponibles'));
  }
  const url = fileUrl(repo, file.path);
  const fileName = modelFileName(baseName(file.path), file.size, url);
  // Solo a los modelos con licencia: el resto no necesita saber quién eres.
  const token = gated ? await hfToken() : null;
  const id = await native.enqueue(url, fileName, baseName(file.path), token);
  const entry: PendingDownload = {id, repo, file: file.path, fileName, size: file.size};
  saveDownloads([...loadDownloads().filter(d => d.fileName !== fileName), entry]);
  console.info(`[descarga] empieza ${repo}/${file.path} · ${(file.size / 1e9).toFixed(2)} GB`);
  return entry;
}

export async function cancelDownload(id: string): Promise<void> {
  saveDownloads(loadDownloads().filter(d => d.id !== id));
  await native?.cancel(id).catch(() => {});
}

/** Motivos de DownloadManager (COLUMN_REASON) que vale la pena explicar. */
function reasonText(status: string, reason: number | undefined): string | undefined {
  if (status === 'paused') {
    return reason === 2 ? tr('descarga.esperando_red') : tr('descarga.en_pausa_reintentando');
  }
  if (reason === 401 || reason === 403) {
    return tr('descarga.el_modelo_pide_aceptar_la');
  }
  if (reason === 1006) {
    return tr('descarga.no_hay_espacio_en_el');
  }
  if (reason === 404) {
    return tr('descarga.el_archivo_ya_no_esta');
  }
  return reason ? tr('descarga.fallo_codigo', {motivo: reason}) : tr('descarga.fallo');
}

/** Mientras se mueve un archivo terminado: el sondeo siguiente no lo repite. */
const installing = new Set<string>();

/**
 * Mueve lo bajado a MODELS_DIR. Son carpetas de montajes distintos, así que
 * renombrar suele fallar y se copia: unos segundos por GB.
 */
async function install(d: PendingDownload): Promise<void> {
  const src = downloadedPath(d.fileName);
  const dest = `${MODELS_DIR}/${d.fileName}`;
  await fs.mkdir(MODELS_DIR).catch(() => {});
  try {
    await fs.mv(src, dest);
  } catch {
    await fs.cp(src, dest);
    await fs.unlink(src).catch(() => {});
  }
}

/**
 * El estado de cada descarga guardada. Las terminadas se instalan (esperando
 * la copia) y salen de la lista; las fallidas también, con su motivo. Cada
 * una se informa como instalada o fallida una sola vez.
 */
export async function checkDownloads(): Promise<DownloadState[]> {
  const pending = loadDownloads();
  if (!native || pending.length === 0) {
    return [];
  }
  const states: DownloadState[] = [];
  for (const d of pending) {
    if (installing.has(d.id)) {
      states.push({...d, status: 'installing', bytes: d.size});
      continue;
    }
    const q: QueryResult = await native
      .query(d.id)
      .catch((): QueryResult => ({status: 'missing'}));
    if (q.status === 'done') {
      installing.add(d.id);
      try {
        await install(d);
        console.info(`[descarga] instalado ${d.fileName}`);
        states.push({...d, status: 'installed', bytes: d.size});
      } catch (err) {
        console.warn(`[descarga] no se pudo instalar ${d.fileName}: ${(err as Error)?.message ?? err}`);
        states.push({...d, status: 'failed', bytes: 0, note: tr('descarga.no_se_pudo_instalar')});
      } finally {
        saveDownloads(loadDownloads().filter(x => x.id !== d.id));
        installing.delete(d.id);
      }
      continue;
    }
    if (q.status === 'failed' || q.status === 'missing') {
      const note = q.status === 'missing' ? tr('descarga.se_cancelo') : reasonText(q.status, q.reason);
      console.warn(`[descarga] ${d.fileName} · ${note}`);
      saveDownloads(loadDownloads().filter(x => x.id !== d.id));
      await native.cancel(d.id).catch(() => {});
      states.push({...d, status: 'failed', bytes: 0, note});
      continue;
    }
    states.push({
      ...d,
      status: q.status === 'paused' ? 'paused' : q.status === 'running' ? 'running' : 'pending',
      bytes: Number(q.bytes) || 0,
      note: q.status === 'paused' ? reasonText(q.status, q.reason) : undefined,
    });
  }
  return states;
}
