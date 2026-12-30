/**
 * Markdown de las respuestas: bloques, tramos en línea y LaTeX básico.
 *
 * @format
 */

import {splitBlocks} from '../src/lib/markdown/blocks';
import {texToText} from '../src/lib/markdown/latex';
import {splitInline} from '../src/lib/segments';

const plain = (text: string) => ({kind: 'plain', text});

describe('bloques', () => {
  it('títulos, párrafos y separadores', () => {
    expect(splitBlocks('# Uno\ntexto\nsigue\n\n---\n### Tres ##')).toEqual([
      {kind: 'heading', level: 1, spans: [plain('Uno')]},
      {kind: 'paragraph', spans: [plain('texto\nsigue')]},
      {kind: 'rule'},
      {kind: 'heading', level: 3, spans: [plain('Tres')]},
    ]);
  });

  it('un # sin espacio no es título', () => {
    expect(splitBlocks('#hashtag')).toEqual([{kind: 'paragraph', spans: [plain('#hashtag')]}]);
  });

  it('listas con niveles, números, tareas y líneas que continúan', () => {
    const [list] = splitBlocks(
      '- uno\n  - uno.a\n    sigue\n- dos\n\n- tres\n- [x] hecha\n- [ ] pendiente',
    );
    expect(list).toEqual({
      kind: 'list',
      items: [
        {depth: 0, number: null, checked: null, spans: [plain('uno')]},
        {depth: 1, number: null, checked: null, spans: [plain('uno.a\nsigue')]},
        {depth: 0, number: null, checked: null, spans: [plain('dos')]},
        {depth: 0, number: null, checked: null, spans: [plain('tres')]},
        {depth: 0, number: null, checked: true, spans: [plain('hecha')]},
        {depth: 0, number: null, checked: false, spans: [plain('pendiente')]},
      ],
    });
    const [ordered] = splitBlocks('1. a\n2. **b**\n10) c');
    expect(ordered.kind === 'list' && ordered.items.map(it => it.number)).toEqual([1, 2, 10]);
    expect(ordered.kind === 'list' && ordered.items[1].spans).toEqual([{kind: 'strong', text: 'b'}]);
  });

  it('una lista corta el párrafo de antes y lo de después sigue aparte', () => {
    expect(splitBlocks('Pasos:\n1. a\n2. b\nListo.').map(b => b.kind)).toEqual([
      'paragraph',
      'list',
      'paragraph',
    ]);
  });

  it('citas', () => {
    expect(splitBlocks('> uno\n> dos')).toEqual([{kind: 'quote', spans: [plain('uno\ndos')]}]);
  });

  it('tablas con alineación, celdas que faltan y barras escapadas', () => {
    const [table] = splitBlocks(
      '| Modelo | Tamaño | tok/s |\n|:--|:-:|--:|\n| Gemma | 2 GB | 12 |\n| a \\| b | 4 GB |',
    );
    expect(table).toEqual({
      kind: 'table',
      align: ['left', 'center', 'right'],
      header: [[plain('Modelo')], [plain('Tamaño')], [plain('tok/s')]],
      rows: [
        [[plain('Gemma')], [plain('2 GB')], [plain('12')]],
        [[plain('a | b')], [plain('4 GB')], []],
      ],
    });
  });

  it('la cabecera de una tabla a medias es un párrafo hasta que llegan los guiones', () => {
    expect(splitBlocks('| a | b |').map(b => b.kind)).toEqual(['paragraph']);
    expect(splitBlocks('| a | b |\n|---|---|').map(b => b.kind)).toEqual(['table']);
  });

  it('fórmulas aparte, en una línea o en varias, y sin cerrar mientras llegan', () => {
    expect(splitBlocks('$$E = mc^2$$')).toEqual([{kind: 'math', tex: 'E = mc^2', text: 'E = mc²'}]);
    expect(splitBlocks('\\[\n\\frac{a}{b}\n\\]\nfin')).toEqual([
      {kind: 'math', tex: '\\frac{a}{b}', text: 'a/b'},
      {kind: 'paragraph', spans: [plain('fin')]},
    ]);
    expect(splitBlocks('$$x^2 +').map(b => b.kind)).toEqual(['math']);
  });
});

describe('en línea', () => {
  it('enlaces con texto y direcciones sueltas, sin la puntuación final', () => {
    expect(splitInline('ver [la **guía**](https://x.org/a_(b)) o https://y.com/p.')).toEqual([
      plain('ver '),
      {kind: 'link', text: 'la guía', url: 'https://x.org/a_(b)'},
      plain(' o '),
      {kind: 'link', text: 'https://y.com/p', url: 'https://y.com/p'},
      plain('.'),
    ]);
  });

  it('un enlace que no es web queda como texto', () => {
    expect(splitInline('[x](javascript:alert(1))')).toEqual([plain('[x](javascript:alert(1))')]);
  });

  it('tachado y escapes', () => {
    expect(splitInline('~~no~~ \\*sí\\*')).toEqual([
      {kind: 'strike', text: 'no'},
      plain(' *sí*'),
    ]);
    expect(splitInline('**\\$1.9 million**')).toEqual([{kind: 'strong', text: '$1.9 million'}]);
  });

  it('fórmulas en línea, y el dinero no es fórmula', () => {
    expect(splitInline('el $\\text{CO}_2$ y \\(x^2\\)')).toEqual([
      plain('el '),
      {kind: 'math', tex: '\\text{CO}_2', text: 'CO₂'},
      plain(' y '),
      {kind: 'math', tex: 'x^2', text: 'x²'},
    ]);
    expect(splitInline('cuesta $5 y $10')).toEqual([plain('cuesta $5 y $10')]);
    expect(splitInline('`$x$`')).toEqual([{kind: 'code', text: '$x$'}]);
  });
});

describe('LaTeX básico', () => {
  it.each([
    ['\\text{H}_2\\text{O}', 'H₂O'],
    ['x^{2} + y^{n}', 'x² + yⁿ'],
    ['10^{-3}', '10⁻³'],
    ['a_{ij}', 'aᵢⱼ'],
    ['\\frac{1}{2}', '1/2'],
    ['\\frac{a+b}{c}', '(a+b)/c'],
    ['\\sqrt{2}', '√2'],
    ['\\sqrt[3]{x+1}', '³√(x+1)'],
    ['\\alpha \\cdot \\beta \\leq \\pi', 'α · β ≤ π'],
    ['30^\\circ', '30°'],
    ['\\left( a \\right)', '( a )'],
    ['\\mathbb{R}', 'ℝ'],
    ['x \\in \\mathbb{N}', 'x ∈ ℕ'],
    ['5 \\times 3 = 15', '5 × 3 = 15'],
    ['a - b', 'a − b'],
    ['\\text{velocidad media}', 'velocidad media'],
    ['x^{ab3z}', 'x^(ab3z)'],
  ])('%s → %s', (tex, text) => {
    expect(texToText(tex)).toBe(text);
  });

  it('lo que no conoce lo deja sin convertir', () => {
    expect(texToText('\\begin{matrix} a \\end{matrix}')).toBeNull();
    expect(texToText('\\overbrace{x}')).toBeNull();
  });
});
