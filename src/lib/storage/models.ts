/**
 * storage/models
 *
 * Lo que se recuerda de los modelos: el activo, la carga en curso (para
 * saber si la anterior cerró la app), la GPU de cada .litertlm y el lector
 * de imágenes de cada .gguf.
 */

import {KEYS} from './kv';
import {ready} from './schema';

export interface ModelRef {
  path: string;
  name: string;
  sizeBytes: number;
}

/** El modelo que responde: un .gguf en disco o uno servido por un proveedor. */
export type ActiveModel =
  | ({kind: 'local'} & ModelRef)
  | {kind: 'remote'; providerId: string; model: string};

/* ─── Modelo ─── */

function isActiveModel(value: unknown): value is ActiveModel {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const m = value as Record<string, unknown>;
  if (m.kind === 'local') {
    return (
      typeof m.path === 'string' &&
      m.path.length > 0 &&
      typeof m.name === 'string' &&
      typeof m.sizeBytes === 'number'
    );
  }
  if (m.kind === 'remote') {
    return (
      typeof m.providerId === 'string' &&
      typeof m.model === 'string' &&
      m.model.length > 0
    );
  }
  return false;
}

/** El modelo activo, local o remoto, o null. Nunca lanza. */
export function loadActiveModel(): ActiveModel | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.modelActive);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isActiveModel(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveActiveModel(active: ActiveModel): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.modelActive, JSON.stringify(active));
  } catch {
    // Nada que hacer.
  }
}

export function clearActiveModel(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.modelActive);
  } catch {
    // Nada que hacer.
  }
}

/** Referencia al último .gguf cargado, o null si no hay o el activo es remoto. */
export function loadModelRef(): ModelRef | null {
  const active = loadActiveModel();
  if (active?.kind !== 'local') {
    return null;
  }
  const {path, name, sizeBytes} = active;
  return {path, name, sizeBytes};
}

export function saveModelRef(ref: ModelRef): void {
  saveActiveModel({kind: 'local', ...ref});
}

/**
 * Suelta la referencia al .gguf. Si el activo es remoto no hay nada local que
 * soltar, y borrarlo dejaría al usuario sin el modelo que eligió.
 */
export function clearModelRef(): void {
  if (loadActiveModel()?.kind === 'local') {
    clearActiveModel();
  }
}

/* ─── Carga en curso ─── */

/**
 * Un .gguf que no cabe no siempre lanza: si el sistema mata el proceso por
 * memoria, o el backend nativo aborta, la app se cierra sin que llegue ningún
 * error a JS y el intento de reserva nunca corre. Por eso la carga se apunta
 * antes de empezar (MMKV escribe en el acto) y se borra al terminar. Si al
 * volver a abrir la marca sigue ahí, esa carga cerró la app.
 */
export interface PendingLoad {
  path: string;
  /** Cargas de este archivo que empezaron y cerraron la app. */
  crashes: number;
}

export function loadPendingLoad(): PendingLoad | null {
  const s = ready();
  if (!s) {
    return null;
  }
  try {
    const raw = s.getString(KEYS.modelLoading);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.path === 'string' &&
      typeof parsed?.crashes === 'number'
    ) {
      return {path: parsed.path, crashes: parsed.crashes};
    }
  } catch {
    // Marca ilegible: como si no hubiera.
  }
  return null;
}

/**
 * Apunta que empieza la carga de `path` y devuelve cuántas veces esa misma
 * carga cerró antes la app. Una marca de otro archivo ya no sirve y se pisa.
 */
export function beginModelLoad(path: string): number {
  const previous = loadPendingLoad();
  const crashes = previous?.path === path ? previous.crashes + 1 : 0;
  const s = ready();
  if (s) {
    try {
      s.set(KEYS.modelLoading, JSON.stringify({path, crashes}));
    } catch {
      // Sin marca solo se pierde la protección, no la carga.
    }
  }
  return crashes;
}

/** La carga terminó, bien o con un error que sí llegó a JS. */
export function endModelLoad(): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.remove(KEYS.modelLoading);
  } catch {
    // Nada que hacer.
  }
}

/* ─── GPU de LiteRT-LM ─── */

/**
 * Archivos .litertlm cuya última carga en GPU falló. Probar la GPU cuesta
 * una carga entera antes de caer a CPU: la siguiente va directo a CPU. Pero
 * la marca no es para siempre: el fallo suele ser de memoria (Gemma E4B
 * falló con otras apps abiertas y cargó en GPU con ellas cerradas), así que
 * tras esa carga en CPU se borra y la siguiente vuelve a probar la GPU.
 */
function readGpuFailed(): string[] {
  const s = ready();
  if (!s) {
    return [];
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.litertGpuFailed) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(p => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

export function hasGpuFailed(path: string): boolean {
  return readGpuFailed().includes(path);
}

export function clearGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || !current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify(current.filter(p => p !== path)));
  } catch {
    // Con la marca, la próxima carga va en CPU una vez más, nada más.
  }
}

export function markGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify([...current, path]));
  } catch {
    // Sin la marca se vuelve a probar la GPU, nada más.
  }
}

export function forgetGpuFailed(path: string): void {
  const s = ready();
  const current = readGpuFailed();
  if (!s || !current.includes(path)) {
    return;
  }
  try {
    s.set(KEYS.litertGpuFailed, JSON.stringify(current.filter(p => p !== path)));
  } catch {
    // Queda apuntado; solo cuesta cargar en CPU.
  }
}

/**
 * CPU o GPU, elegido por el usuario para cada .litertlm (el aviso de GPU de
 * confirmLoad). Las cargas que no pasan por el aviso, como la del arranque,
 * respetan la elección; sin elección, el arranque pregunta antes de cargar
 * en GPU un modelo grande.
 */
export type BackendChoice = 'cpu' | 'gpu';

function readBackendChoices(): Record<string, BackendChoice> {
  const s = ready();
  if (!s) {
    return {};
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.litertBackendChoice) ?? '{}');
    const out: Record<string, BackendChoice> = {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [path, choice] of Object.entries(parsed)) {
        if (choice === 'cpu' || choice === 'gpu') {
          out[path] = choice;
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadBackendChoice(path: string): BackendChoice | null {
  return readBackendChoices()[path] ?? null;
}

export function saveBackendChoice(path: string, choice: BackendChoice): void {
  const s = ready();
  const current = readBackendChoices();
  if (!s || current[path] === choice) {
    return;
  }
  try {
    s.set(KEYS.litertBackendChoice, JSON.stringify({...current, [path]: choice}));
  } catch {
    // Sin la elección guardada, el arranque vuelve a preguntar, nada más.
  }
}

/**
 * Lector de imágenes (mmproj) de cada .gguf, por nombre de archivo de los
 * dos. Depende del modelo y no de la cuantización: varias versiones del mismo
 * modelo pueden apuntar al mismo mmproj.
 */
export function loadMmprojMap(): Record<string, string> {
  const s = ready();
  if (!s) {
    return {};
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.modelMmproj) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

/** Asocia (o con null, suelta) el mmproj de un modelo. */
export function saveMmproj(modelFile: string, mmprojFile: string | null): void {
  const s = ready();
  if (!s) {
    return;
  }
  const map = loadMmprojMap();
  if (mmprojFile) {
    map[modelFile] = mmprojFile;
  } else {
    delete map[modelFile];
  }
  try {
    s.set(KEYS.modelMmproj, JSON.stringify(map));
  } catch {
    // Sin guardar: el modelo carga sin lector, que es lo de antes.
  }
}

/* ─── Descargas de Hugging Face ─── */

export interface PendingDownload {
  /** Id del gestor de descargas de Android. */
  id: string;
  repo: string;
  /** Ruta del archivo en el repo. */
  file: string;
  /** Nombre con que queda instalado (modelFileName). */
  fileName: string;
  size: number;
}

export function loadDownloads(): PendingDownload[] {
  const s = ready();
  if (!s) {
    return [];
  }
  try {
    const parsed = JSON.parse(s.getString(KEYS.modelDownloads) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter(d => typeof d?.id === 'string' && typeof d?.fileName === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveDownloads(list: PendingDownload[]): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.modelDownloads, JSON.stringify(list));
  } catch {
    // Sin guardar: la descarga sigue en Android, pero la app no la instalará sola.
  }
}
