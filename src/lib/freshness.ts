/**
 * Preguntas que solo se responden bien con datos de hoy, o con un dato
 * puntual (quién, cuándo, cuántos) que un modelo chico suele inventar.
 *
 * El system prompt le pide al modelo que busque en esos casos, y los modelos
 * chicos no siempre obedecen: Qwen3.5-4B Q4_K_M contestó "¿a cuánto está el
 * dólar hoy en Chile?" de memoria, con "$35.15 en diciembre de 2024". Para
 * esas preguntas la app busca antes de preguntarle al modelo, que responde ya
 * con los resultados delante.
 *
 * Buscar antes también es más rápido en un .gguf: la vía del comando
 * [BUSCAR:…] son dos completions, y con un modelo híbrido (Qwen3.5) la
 * segunda vuelve a leer el prompt entero, porque llama.rn no puede recortar
 * su caché a medias.
 *
 * Es a propósito estrecho: una búsqueda de más cuesta 20-40 s en un .gguf.
 * Ante la duda, no; el modelo todavía puede pedirla él.
 */

/** Preguntas más largas son textos pegados: un "hoy" ahí no dice nada. */
const MAX_CHARS = 200;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Temas que por sí solos piden datos del día. */
const TOPIC =
  /\b(precios?|cotizacion|tipo de cambio|valor (del?|de la) (dolar|euro|uf|utm|bitcoin|cobre|peso|oro)|a cuanto (esta|anda|va)|clima|pronostico|temperatura (en|de|hoy|para)|quien gano|quien va ganando|resultados? del?|marcador|como (salio|quedo|va) (el|la)|noticias?|busca(r|me)? en (internet|la web|google)|buscalo|buscame)\b/;

/** Marcas de "ahora". Solas no bastan: hacen falta en una pregunta. */
const NOW =
  /\b(hoy|ahora|actual(es|mente)?|ultim[oa]s?|reciente(s|mente)?|en vivo|esta semana|este (mes|ano|fin de semana)|ayer)\b/;

const QUESTION = /\?|\b(que|quien|quienes|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|donde|cuando)\b/;

/**
 * Datos puntuales que un modelo de 1 a 4 mil millones de parámetros recuerda
 * mal y completa con algo plausible: cargos, autores, fechas, cifras,
 * lugares. Sin "qué es" ni "cómo funciona": eso lo explica bien de memoria.
 */
const FACT =
  /\b(quien(es)? (es|son|fue|fueron|era) (el|la|los|las) (presidente|presidenta|ministr[oa]|alcalde|alcaldesa|director|directora|ceo|fundador|fundadora|dueno|duena|autor|autora|campeon|campeona|lider|rey|reina|papa)|quien (escribio|invento|descubrio|creo|fundo|dirigio|pinto|compuso|canta|protagoniza)|cuando (nacio|murio|fallecio|se fundo|se creo|se invento|se descubrio|ocurrio|empezo|comenzo|termino|se estreno|salio|se lanzo|fue fundad[oa])|en que (ano|fecha|siglo)|cuant[oa]s (habitantes|anos tiene)|cuanto (mide|pesa)|poblacion de|capital de|donde (nacio|murio|queda))\b/;

/** "¿Quién es Gabriela Mistral?": un nombre propio, con mayúscula. */
const WHO_NAME = /\bqui[eé]n(es)? (es|son|fue|fueron|era) [A-ZÁÉÍÓÚÑ]/;

/** Lo que el modelo ya sabe o hace sin internet, aunque diga "hoy". */
const OFFLINE =
  /\b(que (dia|fecha|hora) es|escrib(e|eme|elo|ela|ir|irme|amos)|redact\w*|traduc\w*|resum\w*|explica\w*|calcul\w*|codigo|programa|funcion|poema|cuento|chiste)\b/;

export function needsFreshData(text: string): boolean {
  if (text.length > MAX_CHARS) {
    return false;
  }
  const t = normalize(text);
  if (OFFLINE.test(t)) {
    return false;
  }
  return (
    TOPIC.test(t) ||
    FACT.test(t) ||
    WHO_NAME.test(text) ||
    (NOW.test(t) && QUESTION.test(t))
  );
}

/** La consulta para el buscador: la pregunta tal cual, sin signos. */
export function freshQuery(text: string): string {
  return text
    .replace(/[¿?¡!"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150);
}
