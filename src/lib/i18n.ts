/**
 * Los textos de la interfaz y el idioma en que salen. Se escriben en español
 * en `src/locales/es.json` y el código los pide por su clave:
 * `tr('chat.un_proveedor')`. Sirve igual dentro y fuera de React.
 *
 * Los datos van entre llaves («pesa {tamano}.») y se pasan aparte, para que
 * cada idioma los ponga donde le toque. Lo que un idioma no traiga sale en
 * inglés.
 */

import {useSyncExternalStore} from 'react';
import {NativeModules} from 'react-native';
import bn from '../locales/bn.json';
import de from '../locales/de.json';
import en from '../locales/en.json';
import es from '../locales/es.json';
import fr from '../locales/fr.json';
import hi from '../locales/hi.json';
import id from '../locales/id.json';
import it from '../locales/it.json';
import ja from '../locales/ja.json';
import ko from '../locales/ko.json';
import ms from '../locales/ms.json';
import ru from '../locales/ru.json';
import ta from '../locales/ta.json';
import th from '../locales/th.json';
import tl from '../locales/tl.json';
import trTexts from '../locales/tr.json';
import ur from '../locales/ur.json';
import vi from '../locales/vi.json';
import zhHant from '../locales/zh-Hant.json';
import {loadLanguage, saveLanguage} from './storage';

export type TextKey = keyof typeof es;
type Texts = Partial<Record<TextKey, string>>;

/** Cada idioma con su nombre en inglés, para el modelo, y en su propia escritura, y sus textos. */
export const LANGUAGES = {
  es: {english: 'Spanish', name: 'Español', texts: es as Texts},
  en: {english: 'English', name: 'English', texts: en as Texts},
  de: {english: 'German', name: 'Deutsch', texts: de as Texts},
  fr: {english: 'French', name: 'Français', texts: fr as Texts},
  it: {english: 'Italian', name: 'Italiano', texts: it as Texts},
  ru: {english: 'Russian', name: 'Русский', texts: ru as Texts},
  tr: {english: 'Turkish', name: 'Türkçe', texts: trTexts as Texts},
  ja: {english: 'Japanese', name: '日本語', texts: ja as Texts},
  ko: {english: 'Korean', name: '한국어', texts: ko as Texts},
  'zh-Hant': {english: 'Traditional Chinese', name: '繁體中文', texts: zhHant as Texts},
  hi: {english: 'Hindi', name: 'हिन्दी', texts: hi as Texts},
  bn: {english: 'Bengali', name: 'বাংলা', texts: bn as Texts},
  ta: {english: 'Tamil', name: 'தமிழ்', texts: ta as Texts},
  ur: {english: 'Urdu', name: 'اردو', texts: ur as Texts},
  id: {english: 'Indonesian', name: 'Bahasa Indonesia', texts: id as Texts},
  ms: {english: 'Malay', name: 'Bahasa Melayu', texts: ms as Texts},
  th: {english: 'Thai', name: 'ไทย', texts: th as Texts},
  vi: {english: 'Vietnamese', name: 'Tiếng Việt', texts: vi as Texts},
  tl: {english: 'Tagalog', name: 'Tagalog', texts: tl as Texts},
};

export type LanguageId = keyof typeof LANGUAGES;
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as LanguageId[];

function isLanguage(id: string | null): id is LanguageId {
  return id !== null && Object.hasOwn(LANGUAGES, id);
}

/** Códigos que Android usa y no coinciden con los de aquí. */
const ALIASES: Record<string, string> = {fil: 'tl', in: 'id', zh: 'zh-Hant'};

/** El idioma del teléfono («es_CL» es español), o inglés si no está. */
export function deviceLanguage(): LanguageId {
  const native = NativeModules.I18nManager;
  const locale: string =
    native?.localeIdentifier ?? native?.getConstants?.()?.localeIdentifier ?? '';
  const code = locale.split(/[_-]/)[0].toLowerCase();
  const id = ALIASES[code] ?? code;
  return isLanguage(id) ? id : 'en';
}

/* ─── El idioma en uso ─── */

let current: LanguageId | null = null;
const listeners = new Set<() => void>();

/** El elegido en ajustes; si no se eligió ninguno, el del teléfono. */
export function language(): LanguageId {
  if (current === null) {
    const saved = loadLanguage();
    current = isLanguage(saved) ? saved : deviceLanguage();
  }
  return current;
}

export function setLanguage(id: LanguageId): void {
  current = id;
  saveLanguage(id);
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * El idioma, y volver a dibujar cuando cambie. Hace falta en la raíz de la app
 * y en cada componente con `memo`, que no se entera de lo que cambia arriba.
 */
export function useLanguage(): LanguageId {
  return useSyncExternalStore(subscribe, language);
}

/* ─── Textos ─── */

type Vars = Record<string, string | number | null | undefined>;

function fill(text: string, vars?: Vars): string {
  return vars
    ? text.replace(/\{(\w+)\}/g, (hole, name) => (name in vars ? String(vars[name]) : hole))
    : text;
}

export function tr(key: TextKey, vars?: Vars): string {
  return fill(LANGUAGES[language()].texts[key] ?? LANGUAGES.en.texts[key] ?? es[key], vars);
}

/**
 * Lo que recibe el modelo: en español si la app está en español, y en inglés
 * en los demás idiomas, que es lo que mejor siguen los modelos chicos.
 */
export function forModel<T>(spanish: T, english: T): T {
  return language() === 'es' ? spanish : english;
}

/**
 * En qué idioma contestar, por su nombre y al final de lo que lee el modelo:
 * con resultados en inglés, Gemma 4 E2B contestaba en inglés una pregunta en
 * hindi aunque el prompt pidiera «the user's language».
 */
export function replyLanguage(): string {
  return `Reply in ${LANGUAGES[language()].english}, unless the user wrote in another language.`;
}

/**
 * Los errores de los módulos de Kotlin llegan en español: si es uno de los
 * conocidos (`nativo.*`), se dice en el idioma de la app; si no, tal cual.
 */
export function trNative(message: string, vars?: Vars): string {
  const key = (Object.keys(es) as TextKey[]).find(
    k => k.startsWith('nativo.') && fill(es[k], vars) === message,
  );
  return key ? tr(key, vars) : message;
}

/** Con un decimal, y la coma o el punto que use el idioma: «2,3». */
export function decimal(n: number): string {
  return n.toFixed(1).replace('.', tr('numero.decimal'));
}

/** Con los miles separados como en el idioma, en cifras latinas: «32.768». */
export function grouped(n: number): string {
  return n.toLocaleString(`${language()}-u-nu-latn`);
}
