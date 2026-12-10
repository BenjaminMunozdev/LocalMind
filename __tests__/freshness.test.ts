import {freshQuery, needsFreshData} from '../src/lib/freshness';

describe('needsFreshData', () => {
  it.each([
    'A cuánto está el valor de el dólar hoy en chile?',
    '¿precio del cobre?',
    '¿Cómo va el clima en Santiago?',
    '¿Quién ganó el partido de Colo-Colo?',
    'resultado del Real Madrid',
    'noticias de Chile',
    '¿Cuál es el último iPhone?',
    '¿qué pasó ayer en el Congreso?',
    'búscalo en internet',
    'valor de la UF',
    // Datos puntuales que un modelo chico inventa.
    '¿Quién es el presidente de Argentina?',
    '¿quién es Gabriela Mistral?',
    '¿Cuándo nació Pablo Neruda?',
    '¿en qué año se fundó Santiago?',
    '¿Cuántos habitantes tiene Chile?',
    '¿cuál es la capital de Australia?',
    '¿Quién escribió Cien años de soledad?',
    '¿cuánto mide el Aconcagua?',
    '¿dónde nació Violeta Parra?',
  ])('busca: %s', text => {
    expect(needsFreshData(text)).toBe(true);
  });

  it.each([
    'hola',
    '¿qué es el dólar observado?',
    'explícame por qué sube el dólar hoy',
    'escríbeme un poema para hoy',
    '¿qué día es hoy?',
    'traduce "today" al español',
    'resume esto: hoy fui al mercado y compré pan',
    'hoy me siento cansado',
    '¿cómo hago una función en Python?',
    `¿qué opinas de este texto? ${'a'.repeat(300)} hoy`,
    '¿quién eres?',
    '¿quién es mejor para programar, Python o Java?',
    '¿qué es la fotosíntesis?',
    '¿cómo funciona un motor eléctrico?',
    '¿cuándo debo regar un cactus?',
    'explícame quién fue Napoleón',
  ])('no busca: %s', text => {
    expect(needsFreshData(text)).toBe(false);
  });
});

it('freshQuery quita los signos y acorta', () => {
  expect(freshQuery('¿A cuánto está   el dólar hoy?')).toBe('A cuánto está el dólar hoy');
  expect(freshQuery('x'.repeat(400))).toHaveLength(150);
});
