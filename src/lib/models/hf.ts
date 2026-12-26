/**
 * models/hf
 *
 * Buscar modelos en Hugging Face con su API pública, sin clave: los .gguf
 * (llama.rn) y los .litertlm (LiteRT-LM), con los archivos de cada uno y cuál
 * conviene en este teléfono.
 */

import {tr} from '../i18n';

const HF = 'https://huggingface.co';

/** Id en el Keystore del token de lectura de Hugging Face (ver lib/secrets). */
export const HF_TOKEN_SECRET = 'hf.token';
export const HF_TOKENS_PAGE = `${HF}/settings/tokens`;

/** La página del modelo, donde se acepta su licencia. */
export function modelPage(repo: string): string {
  return `${HF}/${repo}`;
}
const LIMIT = 20;

export interface HfModel {
  id: string;
  downloads: number;
  /** false, o 'auto' / 'manual' si pide aceptar la licencia con una cuenta. */
  gated: false | string;
}

export interface HfFile {
  /** Ruta dentro del repo; puede llevar carpetas. */
  path: string;
  size: number;
}

async function getJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(tr('descarga.no_se_pudo_conectar_con'));
  }
  if (!res.ok) {
    throw new Error(tr('descarga.hugging_face_respondio_http', {estado: res.status}));
  }
  return res.json();
}

/** Los modelos que coinciden, de los dos formatos, los más descargados primero. */
export async function searchModels(query: string): Promise<HfModel[]> {
  const q = query.trim();
  const base =
    `${HF}/api/models?sort=downloads&direction=-1&limit=${LIMIT}` +
    '&expand[]=downloads&expand[]=gated' +
    (q ? `&search=${encodeURIComponent(q)}` : '');
  const lists = await Promise.all(
    ['gguf', 'litert-lm'].map(f => getJson(`${base}&filter=${f}`)),
  );
  const seen = new Map<string, HfModel>();
  for (const list of lists) {
    for (const m of Array.isArray(list) ? list : []) {
      if (typeof m?.id === 'string' && !seen.has(m.id)) {
        seen.set(m.id, {
          id: m.id,
          downloads: Number(m.downloads) || 0,
          gated: m.gated ? String(m.gated) : false,
        });
      }
    }
  }
  return [...seen.values()].sort((a, b) => b.downloads - a.downloads);
}

/**
 * Lo que no es un modelo que la app cargue: el lector de imágenes, la matriz
 * de importancia, los .gguf partidos en varios archivos, los Q4_0_4_4 y
 * parecidos (llama.cpp los quitó: ya no cargan) y las variantes de .litertlm
 * para web, NPU o chips concretos (el genérico es el de Android).
 */
const NOT_A_MODEL =
  /mmproj|imatrix|q4_0_\d_\d|-\d{5}-of-\d{5}\.gguf$|[-_](web|gpu|npu|google_tensor|qualcomm|coreai|intel|mediatek)/i;

export function modelFiles(tree: unknown): HfFile[] {
  return (Array.isArray(tree) ? tree : [])
    .filter(
      (f): f is {path: string; size: number} =>
        f?.type === 'file' &&
        typeof f.path === 'string' &&
        /\.(gguf|litertlm)$/i.test(f.path) &&
        !NOT_A_MODEL.test(f.path),
    )
    .map(f => ({path: f.path, size: Number(f.size) || 0}))
    .sort((a, b) => a.size - b.size);
}

/** Los archivos de modelo de un repo, del más liviano al más pesado. */
export async function listModelFiles(repo: string): Promise<HfFile[]> {
  return modelFiles(await getJson(`${HF}/api/models/${repo}/tree/main?recursive=true`));
}

/**
 * El archivo que conviene: Q4_0 (el más rápido medido en este teléfono), si
 * no Q4_K_M, y en un repo de .litertlm, el único que queda. Solo entre los
 * que caben.
 */
export function recommendedFile(files: HfFile[], usableBytes: number): string | null {
  const fits = files.filter(f => f.size <= usableBytes);
  const pick =
    fits.find(f => /q4_0/i.test(f.path)) ??
    fits.find(f => /q4_k_m/i.test(f.path)) ??
    (fits.length === 1 && fits[0].path.endsWith('.litertlm') ? fits[0] : undefined);
  return pick?.path ?? null;
}

export function fileUrl(repo: string, path: string): string {
  return `${HF}/${repo}/resolve/main/${path.split('/').map(encodeURIComponent).join('/')}?download=true`;
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
