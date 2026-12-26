/**
 * Exportar una tabla de una respuesta: a xlsx, a csv y a texto con
 * tabuladores (para pegarla en una hoja de cálculo y que caiga en celdas).
 */

import type {Span} from '../segments';
import {zipStore} from './zip';

/** Una tabla ya en texto plano: la cabecera y las filas. */
export interface PlainTable {
  header: string[];
  rows: string[][];
}

/** El texto de una celda, sin las marcas del markdown. */
export function spansToText(spans: Span[]): string {
  return spans
    .map(span => (span.kind === 'math' ? span.text ?? span.tex : span.text))
    .join('')
    .trim();
}

export function plainTable(header: Span[][], rows: Span[][][]): PlainTable {
  return {
    header: header.map(spansToText),
    rows: rows.map(row => row.map(spansToText)),
  };
}

/** Para pegar: tabuladores entre celdas y saltos entre filas. */
export function toTsv(table: PlainTable): string {
  const clean = (cell: string) => cell.replace(/[\t\r\n]+/g, ' ');
  return [table.header, ...table.rows].map(row => row.map(clean).join('\t')).join('\n');
}

/**
 * CSV con comas, comillas donde hacen falta y saltos CRLF. Lleva BOM para
 * que Excel lo lea en UTF-8 (sin ella, los acentos salen mal).
 */
export function toCsv(table: PlainTable): string {
  const quote = (cell: string) =>
    /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  const body = [table.header, ...table.rows].map(row => row.map(quote).join(',')).join('\r\n');
  return `\uFEFF${body}\r\n`;
}

/**
 * Un número que se puede pasar a celda numérica sin cambiarlo: «12», «-3.5».
 * «007», «3,5» o «1.234.567» se quedan como texto: no está claro qué son.
 * «1.234» también: en español suele ser mil doscientos treinta y cuatro.
 */
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const THOUSANDS = /^-?\d{1,3}\.\d{3}$/;
const isNumber = (value: string) => NUMBER.test(value) && !THOUSANDS.test(value);

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Caracteres de control que XML no admite: hay que nombrarlos.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/** «A», «B», … «Z», «AA»: el nombre de una columna. */
export function columnName(index: number): string {
  let name = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const HEAD = XML_HEAD;

function sheetXml(table: PlainTable): string {
  const width = table.header.length;
  const all = [table.header, ...table.rows];
  // Ancho de cada columna: su texto más largo, con tope.
  const cols = table.header
    .map((_, c) => {
      const chars = Math.max(...all.map(row => (row[c] ?? '').length));
      const w = Math.min(60, Math.max(8, chars + 2));
      return `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`;
    })
    .join('');
  const rows = all
    .map((row, r) => {
      const cells = Array.from({length: width}, (_, c) => {
        const value = row[c] ?? '';
        const ref = `${columnName(c)}${r + 1}`;
        // La cabecera, en negrita (estilo 1 de styles.xml).
        const style = r === 0 ? ' s="1"' : '';
        if (!value) {
          return r === 0 ? `<c r="${ref}"${style}/>` : '';
        }
        if (r > 0 && isNumber(value)) {
          return `<c r="${ref}"><v>${value}</v></c>`;
        }
        return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
      }).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  // La cabecera queda fija al desplazar.
  return (
    HEAD +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`
  );
}

/**
 * Un libro con una hoja por tabla, con la cabecera en negrita y fija. Una
 * sola tabla va en la hoja «tabla»; varias, en «tabla 1», «tabla 2»…
 */
export function toXlsx(tables: PlainTable | PlainTable[]): Uint8Array {
  const list = Array.isArray(tables) ? tables : [tables];
  const sheetName = (i: number) => (list.length === 1 ? 'tabla' : `tabla ${i + 1}`);
  const encoder = new TextEncoder();
  const files: Record<string, string> = {
    '[Content_Types].xml':
      HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      list
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels':
      HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
    'xl/workbook.xml':
      HEAD +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
      list.map((_, i) => `<sheet name="${sheetName(i)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      list
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join('') +
      `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
    'xl/styles.xml':
      HEAD +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '</styleSheet>',
  };
  list.forEach((table, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(table);
  });
  return zipStore(
    Object.entries(files).map(([name, xml]) => ({name, data: encoder.encode(xml)})),
  );
}
