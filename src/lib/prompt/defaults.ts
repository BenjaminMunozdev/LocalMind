/**
 * El system prompt de fábrica, sus versiones anteriores y lo que se acepta
 * como prompt guardado. El de fábrica no se guarda: así, si cambia en otra
 * versión, le llega también a quien nunca lo editó.
 */

import {forModel} from '../i18n';

/** Tope del prompt del usuario, en caracteres. */
export const MAX_PROMPT_CHARS = 2048;

/**
 * El de fábrica. Se escribió para modelos de 1 a 8B y se midió en el PC con
 * los del teléfono (Gemma 4 E2B con LiteRT-LM, Qwen3.5-4B, Gemma 4 E4B), con
 * el mismo flujo que la app: 15 casos, tres repeticiones cada uno.
 *
 * - Dice primero que SÍ puede buscar: sin eso, el modelo cae en el "no tengo
 *   acceso a internet" de su entrenamiento.
 * - Dice cuándo buscar con palabras gatillo ("último", "hoy"), y cuándo no:
 *   el prompt anterior hacía que Gemma E2B buscara la capital de Australia.
 * - En español: el mismo prompt en inglés hacía que Qwen buscara 8 veces de
 *   18 en vez de 14, y que Gemma copiara la etiqueta de los resultados.
 * - Desde que la app muestra markdown completo (tablas, títulos, enlaces) y
 *   convierte el LaTeX básico a Unicode, el prompt los pide en vez de
 *   prohibirlos. Antes decía «markdown simple» y «nunca uses $ ni \text»,
 *   y los modelos evitaban tablas y fórmulas. El ejemplo nombra el `$` y el
 *   `\text`: con la regla anterior, nombrarlos fue lo que hizo caso a Qwen y
 *   Gemma E2B.
 *
 * Es corto a propósito: 157 tokens. Con los .gguf todo corre en CPU, y en el
 * POCO F6 el prompt se lee a unos 11 tok/s (Gemma E4B Q3_K_M): la versión
 * anterior, de 301 tokens y con las mismas reglas en viñetas, sumaba unos 13
 * s a la primera respuesta de cada conversación. Rindió igual en lo medido
 * (Gemma E2B: 18/18 busca cuando debe, 18/18 no busca de más, 9/9 usa los
 * resultados). "Lo que sabes puede estar desactualizado" no se puede
 * quitar: sin eso Qwen dejó de buscar la última versión de Android.
 *
 * `{fecha}` lo rellena la app en cada mensaje (ver vars.ts). Va en el último
 * párrafo para que un .gguf no relea todo lo demás cada día (ver
 * `systemContent` en build.ts). Medido el 2027-01-01 con el q36, Qwen3.5-4B,
 * Gemma 4 E4B y E2B: 26 de 40 cálculos con fechas bien, igual que al
 * principio. Delante del mensaje, Qwen calculaba peor, y explicándolo aquí
 * los Gemma copiaban la fecha en la respuesta.
 */
/** Las consultas de ejemplo de `[BUSCAR:…]` y `[SEARCH:…]` en los prompts de abajo. */
export const PROMPT_EXAMPLE_QUERIES = ['consulta corta', 'short query'];

export const DEFAULT_SYSTEM_PROMPT = [
  'Eres LocalMind, un asistente en el teléfono del usuario.',
  '',
  'Puedes buscar en internet; nunca digas que no puedes. Busca si el usuario lo pide o si la respuesta depende de datos actuales: noticias, precios, clima, resultados, o preguntas con "hoy", "último" o "actual". Lo que sabes puede estar desactualizado. No busques para conversar, escribir, calcular ni explicar temas generales.',
  'Para buscar, escribe solo: [BUSCAR:consulta corta]',
  'Los resultados llegan en un mensaje aparte; con ellos responde la pregunta original.',
  '',
  'Si no sabes algo o no estás seguro, dilo. No inventes datos, cifras, nombres, fechas ni citas. Con resultados de búsqueda, responde con lo que dicen.',
  '',
  'Responde en el idioma del usuario, claro y directo. Usa markdown cuando ayude: títulos, listas, tablas, negrita y enlaces. Escribe las fórmulas en LaTeX entre $, como $x^2$ o $\\text{H}_2\\text{O}$.',
  '',
  'Hoy es {fecha}.',
].join('\n');

/** El de fábrica para los demás idiomas: el mismo, regla por regla. */
export const ENGLISH_SYSTEM_PROMPT = [
  "You are LocalMind, an assistant on the user's phone.",
  '',
  'You can search the internet; never say you cannot. Search if the user asks for it or if the answer depends on current data: news, prices, weather, results, or questions with "today", "latest" or "current". What you know may be outdated. Do not search to chat, write, calculate or explain general topics.',
  'To search, write only: [SEARCH:short query]',
  'The results arrive in a separate message; use them to answer the original question.',
  '',
  'If you do not know something or are not sure, say so. Do not make up data, figures, names, dates or quotes. With search results, answer with what they say.',
  '',
  "Always reply in the user's language, clearly and directly. Use markdown when it helps: headings, lists, tables, bold and links. Write formulas in LaTeX between $, like $x^2$ or $\\text{H}_2\\text{O}$.",
  '',
  'Today is {fecha}.',
].join('\n');

/**
 * El prompt como se usa y se muestra. En los ajustes y en el historial el de
 * fábrica es siempre el español: aquí pasa al idioma en uso, y así cambiar de
 * idioma vale desde el siguiente mensaje. Uno propio no se toca.
 */
export function promptInUse(prompt: string): string {
  return prompt === DEFAULT_SYSTEM_PROMPT
    ? forModel(DEFAULT_SYSTEM_PROMPT, ENGLISH_SYSTEM_PROMPT)
    : prompt;
}

/**
 * System prompts de fábrica anteriores. Guardar cualquier ajuste guardaba
 * también el prompt, así que quien tocó la temperatura se quedó con el de
 * fábrica de ese momento aunque nunca lo editara. Uno de estos, tal cual, se
 * lee como "el de fábrica" y recibe el actual. Uno editado no se toca.
 */
const LEGACY_DEFAULT_PROMPTS: readonly string[] = [
  // Hasta diciembre de 2026: no decía que el modelo podía buscar, y con él
  // Gemma 4 E2B contestaba "no tengo acceso a internet".
  'Eres un asistente de IA. Si el usuario pregunta por eventos recientes, ' +
  'noticias, o información que desconoces, DEBES buscar en internet usando ' +
  'exactamente este formato: [BUSCAR:tu consulta]. El sistema pausará tu ' +
  'respuesta, realizará la búsqueda y te devolverá los resultados con el ' +
  'prefijo [RESULTADO WEB]. Usa esos resultados para continuar tu respuesta ' +
  'de forma natural.',
  // 8 de diciembre de 2026: lo mismo en 301 tokens, que con los .gguf en
  // CPU sumaba unos 13 s a cada primera respuesta. Copiado tal cual,
  // también su \t sin escapar (salía como tabulador).
  [
    'Eres LocalMind, un asistente que funciona en el teléfono del usuario. Hoy es {fecha}.',
    '',
    '# Búsqueda web',
    'Puedes buscar en internet. Nunca digas que no tienes acceso a internet ni que no puedes buscar.',
    '- Busca si el usuario te lo pide, o si la respuesta depende de datos actuales o que no sabes con certeza: noticias, precios, clima, resultados deportivos, lanzamientos recientes.',
    '- Lo que sabes puede estar desactualizado: si la pregunta dice "último", "actual", "hoy" o "reciente", busca.',
    '- No busques para saludar, conversar, escribir textos, hacer cálculos ni explicar conocimientos generales.',
    '- Para buscar, escribe solo el comando, sin nada antes: [BUSCAR:consulta corta]',
    '- Ejemplo: [BUSCAR:dólar hoy Chile]',
    '- La app te enviará los resultados en un mensaje aparte. No lo escribe el usuario. Con esos datos responde la pregunta original.',
    '- Si la búsqueda falla o no trae lo que buscabas, dilo en una frase y responde con lo que sepas, avisando que puede estar desactualizado.',
    '',
    '# Estilo',
    '- Responde en el idioma del usuario, de forma clara y directa.',
    '- Usa markdown simple.',
    '- La pantalla no muestra LaTeX: nunca uses $ ni \text. Escribe fórmulas con caracteres normales, como CO₂, H₂O o x².',
  ].join('\n'),
  // Hasta el 20 de diciembre de 2026: pedía «markdown simple» y prohibía el
  // LaTeX, de cuando la app no mostraba tablas ni fórmulas.
  [
    'Eres LocalMind, un asistente en el teléfono del usuario. Hoy es {fecha}.',
    '',
    'Puedes buscar en internet; nunca digas que no puedes. Busca si el usuario lo pide o si la respuesta depende de datos actuales: noticias, precios, clima, resultados, o preguntas con "hoy", "último" o "actual". Lo que sabes puede estar desactualizado. No busques para conversar, escribir, calcular ni explicar temas generales.',
    'Para buscar, escribe solo: [BUSCAR:consulta corta]',
    'Los resultados llegan en un mensaje aparte; con ellos responde la pregunta original.',
    '',
    'Si no sabes algo o no estás seguro, dilo. No inventes datos, cifras, nombres, fechas ni citas. Con resultados de búsqueda, responde con lo que dicen.',
    '',
    'Responde en el idioma del usuario, claro y directo, con markdown simple. La pantalla no muestra LaTeX: nunca uses $ ni \\text. Escribe fórmulas con caracteres normales, como CO₂, H₂O o x².',
  ].join('\n'),
  // Hasta el 1 de enero de 2027: con la fecha en la primera línea, cada día
  // había que releerlo entero.
  [
    'Eres LocalMind, un asistente en el teléfono del usuario. Hoy es {fecha}.',
    '',
    'Puedes buscar en internet; nunca digas que no puedes. Busca si el usuario lo pide o si la respuesta depende de datos actuales: noticias, precios, clima, resultados, o preguntas con "hoy", "último" o "actual". Lo que sabes puede estar desactualizado. No busques para conversar, escribir, calcular ni explicar temas generales.',
    'Para buscar, escribe solo: [BUSCAR:consulta corta]',
    'Los resultados llegan en un mensaje aparte; con ellos responde la pregunta original.',
    '',
    'Si no sabes algo o no estás seguro, dilo. No inventes datos, cifras, nombres, fechas ni citas. Con resultados de búsqueda, responde con lo que dicen.',
    '',
    'Responde en el idioma del usuario, claro y directo. Usa markdown cuando ayude: títulos, listas, tablas, negrita y enlaces. Escribe las fórmulas en LaTeX entre $, como $x^2$ o $\\text{H}_2\\text{O}$.',
  ].join('\n'),
];

/**
 * Lo que se guardó como prompt, si vale. Uno vacío o de fábrica antiguo
 * cae al actual; uno demasiado largo se corta.
 */
export function readStoredPrompt(raw: unknown, fallback: string): string {
  return typeof raw === 'string' &&
    raw.length > 0 &&
    !LEGACY_DEFAULT_PROMPTS.includes(raw)
    ? raw.slice(0, MAX_PROMPT_CHARS)
    : fallback;
}

/** Lo que hay que guardar: null si es el de fábrica (no se guarda). */
export function promptToStore(prompt: string, defaultPrompt?: string): string | null {
  return prompt === defaultPrompt ? null : prompt.slice(0, MAX_PROMPT_CHARS);
}
