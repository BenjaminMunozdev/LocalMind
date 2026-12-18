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
