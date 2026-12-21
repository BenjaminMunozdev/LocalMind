/**
 * Bloques de la prosa: títulos, listas, citas, separadores, tablas y
 * fórmulas aparte. El código y los avisos ya vienen separados
 * (segments.ts); esto parte cada tramo de prosa.
 *
 * Mientras llega el texto, un bloque a medias se ve como lo que parece ser
 * hasta ahí: la cabecera de una tabla es un párrafo hasta que llega la línea
 * de guiones, y una fórmula sin cerrar va hasta el final.
 */

import {splitInline, type Span} from '../segments';
import {texToText} from './latex';

export type Align = 'left' | 'center' | 'right';

export interface ListItem {
  /** Nivel de sangría, desde 0. */
  depth: number;
  /** El número de una lista numerada; null en las de viñetas. */
  number: number | null;
  /** Casilla de una lista de tareas: null si no es tarea. */
  checked: boolean | null;
  spans: Span[];
}

export type MdBlock =
  | {kind: 'paragraph'; spans: Span[]}
  | {kind: 'heading'; level: number; spans: Span[]}
  | {kind: 'list'; items: ListItem[]}
  | {kind: 'quote'; spans: Span[]}
  | {kind: 'rule'}
  | {kind: 'table'; align: Align[]; header: Span[][]; rows: Span[][][]}
  | {kind: 'math'; tex: string; text: string | null};

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)(?:([-*+•])|(\d{1,9})[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const MATH_OPEN = /^\s*(\$\$|\\\[)(.*)$/;

/** Las celdas de una fila «| a | b |», con los \| como texto. */
function cells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function alignOf(cell: string): Align {
  const c = cell.trim();
  if (c.startsWith(':') && c.endsWith(':')) {
    return 'center';
  }
  return c.endsWith(':') ? 'right' : 'left';
}

/** Una fila de tabla: tiene una barra y no es la línea de guiones. */
const isRow = (line: string) => line.includes('|') && line.trim() !== '';

/** Sangría en columnas, con el tabulador como cuatro. */
const indentOf = (spaces: string) => spaces.replace(/\t/g, '    ').length;

export function splitBlocks(text: string): MdBlock[] {
  const lines = text.split('\n');
  const blocks: MdBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    const joined = paragraph.join('\n').trim();
    if (joined) {
      blocks.push({kind: 'paragraph', spans: splitInline(joined)});
    }
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      flushParagraph();
      i++;
      continue;
    }

    // Fórmula aparte: $$ … $$ o \[ … \], en una línea o en varias.
    const math = MATH_OPEN.exec(line);
    if (math) {
      const close = math[1] === '$$' ? '$$' : '\\]';
      const body: string[] = [];
      let rest = math[2];
      let closed = false;
      while (true) {
        const end = rest.indexOf(close);
        if (end >= 0) {
          body.push(rest.slice(0, end));
          closed = true;
          break;
        }
        body.push(rest);
        if (++i >= lines.length) {
          break;
        }
        rest = lines[i];
      }
      if (closed || i >= lines.length) {
        flushParagraph();
        const tex = body.join(' ').trim();
        if (tex) {
          blocks.push({kind: 'math', tex, text: texToText(tex)});
        }
        i++;
        continue;
      }
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        kind: 'heading',
        level: heading[1].length,
        spans: splitInline(heading[2]),
      });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      blocks.push({kind: 'rule'});
      i++;
      continue;
    }

    // Tabla: una fila con barras y, justo debajo, la línea de guiones.
    const next = lines[i + 1];
    if (
      line.includes('|') &&
      next !== undefined &&
      next.includes('-') &&
      (next.includes('|') || line.trim().startsWith('|')) &&
      TABLE_SEPARATOR.test(next)
    ) {
      flushParagraph();
      const head = cells(line);
      const align = cells(next).map(alignOf);
      const rows: Span[][][] = [];
      i += 2;
      while (i < lines.length && isRow(lines[i])) {
        const row = cells(lines[i]);
        rows.push(
          head.map((_, c) => splitInline(row[c] ?? '')),
        );
        i++;
      }
      blocks.push({
        kind: 'table',
        align: head.map((_, c) => align[c] ?? 'left'),
        header: head.map(h => splitInline(h)),
        rows,
      });
      continue;
    }

    if (QUOTE.test(line)) {
      flushParagraph();
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        quoted.push(QUOTE.exec(lines[i])![1]);
        i++;
      }
      blocks.push({kind: 'quote', spans: splitInline(quoted.join('\n').trim())});
      continue;
    }

    if (ITEM.test(line)) {
      flushParagraph();
      // Cada elemento junta su texto (con las líneas que lo continúan) y
      // se parte al final.
      const items: (Omit<ListItem, 'spans'> & {raw: string})[] = [];
      // Las sangrías que se han visto, para pasar columnas a niveles.
      const indents: number[] = [];
      while (i < lines.length) {
        const current = lines[i];
        const item = ITEM.exec(current);
        if (item) {
          const indent = indentOf(item[1]);
          while (indents.length && indent < indents[indents.length - 1]) {
            indents.pop();
          }
          if (!indents.length || indent > indents[indents.length - 1]) {
            indents.push(indent);
          }
          let body = item[4];
          let checked: boolean | null = null;
          const task = TASK.exec(body);
          if (task) {
            checked = task[1] !== ' ';
            body = task[2];
          }
          items.push({
            depth: indents.length - 1,
            number: item[3] !== undefined ? Number(item[3]) : null,
            checked,
            raw: body,
          });
          i++;
          continue;
        }
        // Una línea sangrada sigue el elemento anterior; una vacía seguida
        // de otro elemento no corta la lista.
        if (current.trim() === '') {
          const after = lines[i + 1];
          if (after !== undefined && ITEM.test(after)) {
            i++;
            continue;
          }
          break;
        }
        if (/^\s+\S/.test(current) && items.length) {
          items[items.length - 1].raw += `\n${current.trim()}`;
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        kind: 'list',
        items: items.map(({raw, ...item}) => ({...item, spans: splitInline(raw)})),
      });
      continue;
    }

    paragraph.push(line);
    i++;
  }
  flushParagraph();
  return blocks;
}

