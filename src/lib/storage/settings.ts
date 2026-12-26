/** storage/settings: los ajustes de generación y del proceso. */

import {DEFAULT_THEME, isThemeId, type ThemeId} from '../../theme';
import {promptToStore, readStoredPrompt} from '../prompt';
import {KEYS} from './kv';
import {ready} from './schema';

export interface Settings {
  /** 0.0–2.0 en pasos de 0.1. */
  temperature: number;
  /** null = automático: lo decide el hook según la RAM del dispositivo. */
  contextTokens: number | null;
  systemPrompt: string;
  /**
   * Razonamiento del modelo. Requiere jinja: es la plantilla del propio .gguf
   * la que lo abre o lo cierra. Con false el modelo que igualmente razone se
   * sigue detectando, solo que ya no se le pide que lo haga.
   */
  enableThinking: boolean;
  /**
   * Mantener vivo el proceso en segundo plano con un servicio en primer plano.
   * Con false se hace lo contrario: al salir se detiene la generación y se
   * libera el contexto, y al volver se recarga. Perder el modelo a propósito
   * es mejor que perderlo por sorpresa a media respuesta.
   */
  keepAlive: boolean;
}

/** Pasos del stepper de contexto, como en el artboard. */
export const CONTEXT_STEPS = [2048, 4096, 8192, 16384, 32768] as const;
export const TEMPERATURE_MIN = 0;
export const TEMPERATURE_MAX = 2;
export const TEMPERATURE_STEP = 0.1;

/* ─── Ajustes ─── */

/** Redondea al paso de 0.1 y recorta al rango. Un valor basura cae al defecto. */
export function clampTemperature(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const stepped = Math.round(value / TEMPERATURE_STEP) * TEMPERATURE_STEP;
  const bounded = Math.min(TEMPERATURE_MAX, Math.max(TEMPERATURE_MIN, stepped));
  // El paso de 0.1 en coma flotante deja cola; se corta a un decimal.
  return Math.round(bounded * 10) / 10;
}

/** Solo se acepta un valor de la escalera; cualquier otro se ignora. */
function readContextTokens(value: number | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  return (CONTEXT_STEPS as readonly number[]).includes(value) ? value : null;
}


/**
 * Ajustes guardados, con los defaults del llamante donde no haya nada.
 * Los defaults viven en el hook: la temperatura y el system prompt son suyos,
 * no del almacén.
 */
export function loadSettings(defaults: Settings): Settings {
  const s = ready();
  if (!s) {
    return defaults;
  }
  try {
    const prompt = s.getString(KEYS.settingsSystemPrompt);
    return {
      temperature: s.contains(KEYS.settingsTemperature)
        ? clampTemperature(
            s.getNumber(KEYS.settingsTemperature),
            defaults.temperature,
          )
        : defaults.temperature,
      contextTokens: readContextTokens(s.getNumber(KEYS.settingsContextTokens)),
      systemPrompt: readStoredPrompt(prompt, defaults.systemPrompt),
      enableThinking: s.contains(KEYS.settingsEnableThinking)
        ? s.getBoolean(KEYS.settingsEnableThinking) === true
        : defaults.enableThinking,
      keepAlive: s.contains(KEYS.settingsKeepAlive)
        ? s.getBoolean(KEYS.settingsKeepAlive) === true
        : defaults.keepAlive,
    };
  } catch {
    return defaults;
  }
}

/**
 * Escribe los ajustes juntos. Nunca lanza.
 *
 * Con `defaultPrompt`, un prompt igual al de fábrica no se guarda: así, si el
 * de fábrica cambia en otra versión, le llega también a quien nunca lo editó.
 */
export function saveSettings(settings: Settings, defaultPrompt?: string): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.settingsTemperature, settings.temperature);
    const prompt = promptToStore(settings.systemPrompt, defaultPrompt);
    if (prompt === null) {
      s.remove(KEYS.settingsSystemPrompt);
    } else {
      s.set(KEYS.settingsSystemPrompt, prompt);
    }
    s.set(KEYS.settingsEnableThinking, settings.enableThinking);
    s.set(KEYS.settingsKeepAlive, settings.keepAlive);
    if (settings.contextTokens === null) {
      s.remove(KEYS.settingsContextTokens);
    } else {
      s.set(KEYS.settingsContextTokens, settings.contextTokens);
    }
  } catch {
    // Nada que hacer.
  }
}

/* ─── Tema ─── */

/**
 * El tema guardado. Va aparte de `Settings` porque no es del hook ni del
 * modelo: lo lee el ThemeProvider al arrancar. Un valor desconocido (de otra
 * versión, o basura) cae al café.
 */
export function loadThemeId(): ThemeId {
  const s = ready();
  if (!s) {
    return DEFAULT_THEME;
  }
  try {
    const stored = s.getString(KEYS.settingsTheme);
    return isThemeId(stored) ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Guarda el tema elegido. Nunca lanza. */
export function saveThemeId(id: ThemeId): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.settingsTheme, id);
  } catch {
    // Nada que hacer: el tema sigue aplicado hasta el próximo arranque.
  }
}

/* ─── Decoración y fondo ─── */

/**
 * Una decoración: una imagen (PNG o WebP transparente) detrás de los
 * mensajes. La posición es la de su centro y el tamaño, el lado de su caja,
 * en fracciones del área de mensajes (x e y de su ancho y alto, el tamaño de
 * su ancho): así se adapta a cualquier pantalla.
 */
export interface Decoration {
  id: string;
  path: string;
  x: number;
  y: number;
  size: number;
  opacity: number;
}

/**
 * Imágenes de la conversación, las mismas para todos los temas: hasta ocho
 * decoraciones y un fondo a pantalla completa con un velo del color del tema
 * encima, para que el texto se siga leyendo. Las rutas son copias propias en
 * lib/appearance.
 */
export interface Appearance {
  decor: Decoration[];
  wallpaper: {path: string; veil: number} | null;
}

export const MAX_DECORATIONS = 8;
export const NO_APPEARANCE: Appearance = {decor: [], wallpaper: null};
export const DECOR_OPACITY = {min: 0.1, max: 1, default: 0.4} as const;
export const DECOR_SIZE = {min: 0.08, max: 1, default: 0.48} as const;
export const WALLPAPER_VEIL = {min: 0, max: 0.95, default: 0.7} as const;
/** Dónde quedaba la decoración única de antes: abajo a la derecha. */
export const FIRST_DECOR_SPOT = {x: 0.72, y: 0.8} as const;

/** Recorta al rango y redondea al 5 %; un valor basura cae al defecto. */
export function clampFraction(
  value: unknown,
  range: {min: number; max: number; default: number},
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return range.default;
  }
  const stepped = Math.round(value * 20) / 20;
  return Math.min(range.max, Math.max(range.min, stepped));
}

/** Una posición dentro del área (0 a 1), sin redondear: se arrastra fino. */
export function clampSpot(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback;
}

/** Un tamaño dentro de su rango, sin redondear: se pellizca fino. */
export function clampSize(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(DECOR_SIZE.max, Math.max(DECOR_SIZE.min, value))
    : DECOR_SIZE.default;
}

function readDecoration(value: unknown, index: number): Decoration | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const v = value as Record<string, unknown>;
  if (typeof v.path !== 'string' || !v.path) {
    return null;
  }
  return {
    id: typeof v.id === 'string' && v.id ? v.id : `d${index}`,
    path: v.path,
    x: clampSpot(v.x, FIRST_DECOR_SPOT.x),
    y: clampSpot(v.y, FIRST_DECOR_SPOT.y),
    size: clampSize(v.size),
    opacity: clampFraction(v.opacity, DECOR_OPACITY),
  };
}

function readWallpaper(value: unknown): Appearance['wallpaper'] {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const v = value as Record<string, unknown>;
  return typeof v.path === 'string' && v.path
    ? {path: v.path, veil: clampFraction(v.veil, WALLPAPER_VEIL)}
    : null;
}

export function loadAppearance(): Appearance {
  const s = ready();
  if (!s) {
    return NO_APPEARANCE;
  }
  try {
    const raw = s.getString(KEYS.settingsAppearance);
    if (!raw) {
      return NO_APPEARANCE;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // La primera versión guardaba una sola decoración, como objeto.
    const list = Array.isArray(parsed.decor)
      ? parsed.decor
      : parsed.decor
        ? [parsed.decor]
        : [];
    const decor = list
      .map(readDecoration)
      .filter((d): d is Decoration => d !== null)
      .slice(0, MAX_DECORATIONS);
    return {decor, wallpaper: readWallpaper(parsed.wallpaper)};
  } catch {
    return NO_APPEARANCE;
  }
}

export function saveAppearance(appearance: Appearance): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    if (!appearance.decor.length && !appearance.wallpaper) {
      s.remove(KEYS.settingsAppearance);
    } else {
      s.set(KEYS.settingsAppearance, JSON.stringify(appearance));
    }
  } catch {
    // Nada que hacer.
  }
}

/* ─── Compartir ─── */

/** Si lo compartido desde otra app abre una conversación nueva. De fábrica no. */
export function loadShareToNew(): boolean {
  const s = ready();
  if (!s) {
    return false;
  }
  try {
    return s.getBoolean(KEYS.shareNewChat) ?? false;
  } catch {
    return false;
  }
}

export function saveShareToNew(on: boolean): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.shareNewChat, on);
  } catch {
    // Sin guardar, sigue en la conversación abierta.
  }
}

/* ─── Documentos con proveedores remotos ─── */

/** Si el usuario ya aceptó mandar documentos a un proveedor. De fábrica no. */
export function loadDocsRemote(): boolean {
  const s = ready();
  if (!s) {
    return false;
  }
  try {
    return s.getBoolean(KEYS.docsRemote) ?? false;
  } catch {
    return false;
  }
}

export function saveDocsRemote(on: boolean): void {
  const s = ready();
  if (!s) {
    return;
  }
  try {
    s.set(KEYS.docsRemote, on);
  } catch {
    // Sin guardar, se vuelve a preguntar.
  }
}

/* ─── Idioma ─── */

/** El idioma elegido, o null si nunca se eligió. Lo valida `lib/i18n`. */
export function loadLanguage(): string | null {
  try {
    return ready()?.getString(KEYS.settingsLanguage) ?? null;
  } catch {
    return null;
  }
}

/** Guarda el idioma elegido. Nunca lanza. */
export function saveLanguage(id: string): void {
  try {
    ready()?.set(KEYS.settingsLanguage, id);
  } catch {
    // Nada que hacer: sigue aplicado hasta el próximo arranque.
  }
}
