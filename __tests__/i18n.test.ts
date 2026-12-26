import {NativeModules} from 'react-native';
import {
  decimal,
  deviceLanguage,
  grouped,
  language,
  LANGUAGE_IDS,
  LANGUAGES,
  setLanguage,
  tr,
  trNative,
  type TextKey,
} from '../src/lib/i18n';
import {failedFeedback, isSearchNotice, searchFeedback} from '../src/lib/search';
import {formatForModel} from '../src/lib/search/service';
import {splitSegments} from '../src/lib/segments';
import {loadLanguage} from '../src/lib/storage';
import {relativeTime} from '../src/lib/time';

const es = LANGUAGES.es.texts as Record<TextKey, string>;
const keys = Object.keys(es) as TextKey[];
const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

afterEach(() => setLanguage('es'));

describe.each(LANGUAGE_IDS)('los textos en %s', id => {
  const texts = LANGUAGES[id].texts;

  it('son los mismos que en español, con los mismos datos', () => {
    expect(Object.keys(texts).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect([key, holes(texts[key]!)]).toEqual([key, holes(es[key])]);
    }
  });

  it('conservan los espacios de los bordes y las listas de fechas', () => {
    const edges = (text: string) => [/^\s*/.exec(text)![0], /\s*$/.exec(text)![0]];
    for (const key of keys) {
      expect([key, ...edges(texts[key]!)]).toEqual([key, ...edges(es[key])]);
    }
    expect(texts['tiempo.meses']!.split(',')).toHaveLength(12);
    expect(texts['tiempo.dias']!.split(',')).toHaveLength(7);
  });

  it('reconoce sus avisos de búsqueda y los muestra como avisos', () => {
    setLanguage(id);
    const failed = failedFeedback(
      formatForModel({kind: 'failed', query: 'dólar', reason: tr('busqueda.no_se_pudo_buscar')}),
    );
    for (const notice of [searchFeedback(), failed]) {
      expect(isSearchNotice(notice)).toBe(true);
      expect(splitSegments(notice)).toEqual([
        {kind: 'notice', text: notice.slice('\n> ['.length, -']\n'.length)},
      ]);
    }
    expect(isSearchNotice('hola')).toBe(false);
  });
});

it('pone los datos y deja el hueco que no recibe', () => {
  expect(tr('descarga.pesa', {tamano: '2 GB'})).toBe('pesa 2 GB.');
  expect(tr('descarga.pesa', {})).toBe('pesa {tamano}.');
});

it('cambia de idioma, lo guarda y lo usa en fechas y números', () => {
  setLanguage('en');
  expect(language()).toBe('en');
  expect(loadLanguage()).toBe('en');
  expect(tr('comun.cancelar')).toBe('cancel');
  expect(relativeTime(0, 3 * 60_000)).toBe('3 min ago');
  expect([decimal(2.34), grouped(32768)]).toEqual(['2.3', '32,768']);
  setLanguage('es');
  expect([decimal(2.34), grouped(32768)]).toEqual(['2,3', '32.768']);
});

it('traduce los errores conocidos de Kotlin y deja los demás', () => {
  setLanguage('en');
  expect(trNative('el PDF tiene contraseña')).toBe('the PDF has a password');
  expect(trNative('el archivo está dañado o no es un pdf', {tipo: 'pdf'})).toBe(
    "the file is damaged or isn't a pdf",
  );
  expect(trNative('ENOENT')).toBe('ENOENT');
});

it.each([
  ['es_CL', 'es'],
  ['en_US', 'en'],
  ['pt_BR', 'en'],
  ['', 'en'],
])('el teléfono en «%s» abre la app en %s', (locale, id) => {
  const native = NativeModules.I18nManager;
  NativeModules.I18nManager = {localeIdentifier: locale};
  expect(deviceLanguage()).toBe(id);
  NativeModules.I18nManager = native;
});
