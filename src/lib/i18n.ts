/**
 * Los textos de la interfaz. Se escriben en español en `src/locales/es.json`
 * y el código los pide por su clave: `tr('chat.un_proveedor')`.
 *
 * Los datos van entre llaves («pesa {tamano}.») y se pasan aparte, para que
 * cada idioma los ponga donde le toque.
 */

import es from '../locales/es.json';

export type TextKey = keyof typeof es;

type Vars = Record<string, string | number | null | undefined>;

function fill(text: string, vars?: Vars): string {
  return vars
    ? text.replace(/\{(\w+)\}/g, (hole, name) => (name in vars ? String(vars[name]) : hole))
    : text;
}

export function tr(key: TextKey, vars?: Vars): string {
  return fill(es[key], vars);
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

/** Con los miles separados: «32.768». */
export function grouped(n: number): string {
  return n.toLocaleString('es-ES');
}
