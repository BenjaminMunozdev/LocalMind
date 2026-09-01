/**
 * Hace cumplir la regla del handoff: las pantallas y componentes consumen
 * tokens, nunca literales. Un color a mano o una medida suelta se escapan a
 * la revisión visual, así que se comprueban aquí.
 *
 * @format
 */

import fs from 'fs';
import path from 'path';

const ROOTS = ['src/screens', 'src/components'];

/** Propiedades de estilo que deben salir de `space`, `hairline` o `type`. */
const MEASURE = new RegExp(
  '\\b(padding|margin|gap|rowGap|columnGap|fontSize|lineHeight|letterSpacing|' +
    'borderWidth|borderTopWidth|borderBottomWidth|borderLeftWidth|' +
    'borderRightWidth|borderRadius|minHeight|minWidth|maxWidth|maxHeight)' +
    '[A-Za-z]*\\s*:\\s*(-?\\d+(\\.\\d+)?)\\s*[,}]',
  'g',
);

function sourceFiles(): string[] {
  const out: string[] = [];
  for (const root of ROOTS) {
    const dir = path.join(process.cwd(), root);
    if (!fs.existsSync(dir)) {
      continue;
    }
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.tsx') || name.endsWith('.ts')) {
        out.push(path.join(root, name));
      }
    }
  }
  return out;
}

const files = sourceFiles();

describe('cero literales en pantallas y componentes', () => {
  it('encuentra archivos que revisar', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s no usa colores literales', file => {
    const src = fs.readFileSync(file, 'utf8');
    const hits = src.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? [];
    expect(hits).toEqual([]);
  });

  it.each(files)('%s no usa rgb() ni rgba()', file => {
    const src = fs.readFileSync(file, 'utf8');
    const hits = src.match(/\brgba?\s*\(/g) ?? [];
    expect(hits).toEqual([]);
  });

  it.each(files)('%s no usa medidas literales', file => {
    const src = fs.readFileSync(file, 'utf8');
    const hits: string[] = [];
    let m: RegExpExecArray | null;
    MEASURE.lastIndex = 0;
    while ((m = MEASURE.exec(src)) !== null) {
      // 0 es neutro: no es una medida del diseño.
      if (m[2] !== '0') {
        hits.push(m[0].trim());
      }
    }
    expect(hits).toEqual([]);
  });

  it.each(files)('%s importa del tema', file => {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/from '\.\.?\/(\.\.\/)?theme'/);
  });
});
