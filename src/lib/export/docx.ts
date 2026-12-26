/**
 * Una respuesta a .docx. El modelo nunca escribe el archivo: escribe
 * markdown, como siempre, y esto lo arma con XML fijo. Un markdown torcido
 * da un párrafo de más, nunca un documento que Word no abre.
 *
 * Lo mínimo que Word, Google Docs y WPS aceptan: el documento, los estilos y
 * las relaciones (una por enlace), empaquetados sin comprimir.
 */

import {splitBlocks, type Align, type MdBlock} from '../markdown/blocks';
import {splitSegments, type Span} from '../segments';
import {escapeXml, plainTable, type PlainTable, XML_HEAD} from './table';
import {zipStore} from './zip';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CODE_FONT = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>';
/** A4 menos los márgenes de 2,54 cm, en veinteavos de punto. */
const TEXT_WIDTH = 9026;
const INDENT = 360;

/** Las tablas de una respuesta, en el orden en que aparecen. */
export function tablesIn(text: string): PlainTable[] {
  return splitSegments(text)
    .flatMap(s => (s.kind === 'text' ? splitBlocks(s.text) : []))
    .flatMap(b => (b.kind === 'table' ? [plainTable(b.header, b.rows)] : []));
}

/** Texto con sus saltos de línea como <w:br/>. */
function textRuns(text: string, props: string): string {
  return text
    .split('\n')
    .map(
      (line, i) =>
        `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${i > 0 ? '<w:br/>' : ''}` +
        `<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`,
    )
    .join('');
}

class DocWriter {
  /** Destinos de los enlaces: rId2 en adelante (rId1 son los estilos). */
  readonly links: string[] = [];

  runs(spans: Span[], extra = ''): string {
    return spans
      .map(span => {
        switch (span.kind) {
          case 'strong':
            return textRuns(span.text, extra + '<w:b/>');
          case 'em':
            return textRuns(span.text, extra + '<w:i/>');
          case 'strike':
            return textRuns(span.text, extra + '<w:strike/>');
          case 'code':
            return textRuns(span.text, CODE_FONT + extra);
          case 'math':
            return textRuns(span.text ?? span.tex, extra + '<w:i/>');
          case 'link': {
            this.links.push(span.url);
            const id = `rId${this.links.length + 1}`;
            return (
              `<w:hyperlink r:id="${id}">` +
              textRuns(span.text, extra + '<w:color w:val="0563C1"/><w:u w:val="single"/>') +
              '</w:hyperlink>'
            );
          }
          default:
            return textRuns(span.text, extra);
        }
      })
      .join('');
  }

  paragraph(spans: Span[], pPr = '', extra = ''): string {
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${this.runs(spans, extra)}</w:p>`;
  }

  table(align: Align[], header: Span[][], rows: Span[][][]): string {
    const width = header.length;
    const col = Math.floor(TEXT_WIDTH / Math.max(1, width));
    const border = (side: string) =>
      `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
    const cell = (spans: Span[] | undefined, c: number, head: boolean) => {
      const jc = align[c] && align[c] !== 'left' ? `<w:jc w:val="${align[c]}"/>` : '';
      return (
        `<w:tc><w:tcPr><w:tcW w:w="${col}" w:type="dxa"/></w:tcPr>` +
        this.paragraph(spans ?? [], `<w:spacing w:after="0"/>${jc}`, head ? '<w:b/>' : '') +
        '</w:tc>'
      );
    };
    const row = (cells: Span[][], head: boolean) =>
      `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}` +
      Array.from({length: width}, (_, c) => cell(cells[c], c, head)).join('') +
      '</w:tr>';
    return (
      '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') +
      '</w:tblBorders></w:tblPr><w:tblGrid>' +
      `<w:gridCol w:w="${col}"/>`.repeat(width) +
      '</w:tblGrid>' +
      row(header, true) +
      rows.map(r => row(r, false)).join('') +
      '</w:tbl>'
    );
  }

  block(b: MdBlock): string {
    switch (b.kind) {
      case 'heading':
        return this.paragraph(b.spans, `<w:pStyle w:val="Heading${Math.min(b.level, 3)}"/>`);
      case 'paragraph':
        return this.paragraph(b.spans);
      case 'quote':
        return this.paragraph(b.spans, '<w:pStyle w:val="Quote"/>');
      case 'rule':
        return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>';
      case 'math':
        return this.paragraph([{kind: 'plain', text: b.text ?? b.tex}], '<w:jc w:val="center"/>', '<w:i/>');
      case 'table':
        return this.table(b.align, b.header, b.rows);
      case 'list':
        return b.items
          .map(item => {
            const mark =
              item.checked !== null ? (item.checked ? '☑ ' : '☐ ') : item.number !== null ? `${item.number}. ` : '• ';
            const left = INDENT * (item.depth + 1);
            return this.paragraph(
              [{kind: 'plain', text: mark}, ...item.spans],
              `<w:spacing w:after="60"/><w:ind w:left="${left}" w:hanging="${INDENT}"/>`,
            );
          })
          .join('');
    }
  }

  code(code: string): string {
    return code
      .split('\n')
      .map(line => `<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>${textRuns(line, '')}</w:p>`)
      .join('');
  }
}

const STYLES =
  XML_HEAD +
  `<w:styles xmlns:w="${W}">` +
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>' +
  '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  [32, 28, 24]
    .map(
      (size, i) =>
        `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/>` +
        '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' +
        `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr>` +
        `<w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`,
    )
    .join('') +
  '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
  '<w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/>' +
  '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
  `<w:rPr>${CODE_FONT}<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>` +
  '</w:styles>';

/** La respuesta entera, con sus avisos de la app fuera. */
export function toDocx(text: string): Uint8Array {
  const writer = new DocWriter();
  const parts: string[] = [];
  for (const segment of splitSegments(text)) {
    if (segment.kind === 'code') {
      parts.push(writer.code(segment.code));
    } else if (segment.kind === 'text') {
      parts.push(...splitBlocks(segment.text).map(b => writer.block(b)));
    }
  }
  // Un documento no puede terminar en una tabla: Word pide un párrafo detrás.
  if (parts.length === 0 || parts[parts.length - 1].endsWith('</w:tbl>')) {
    parts.push('<w:p/>');
  }
  const body =
    XML_HEAD +
    `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${parts.join('')}` +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';
  const rels =
    XML_HEAD +
    `<Relationships xmlns="${PKG_RELS}">` +
    `<Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/>` +
    writer.links
      .map(
        (url, i) =>
          `<Relationship Id="rId${i + 2}" Type="${R}/hyperlink" Target="${escapeXml(url)}" TargetMode="External"/>`,
      )
      .join('') +
    '</Relationships>';
  const files: Record<string, string> = {
    '[Content_Types].xml':
      XML_HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels':
      XML_HEAD +
      `<Relationships xmlns="${PKG_RELS}">` +
      `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>` +
      '</Relationships>',
    'word/document.xml': body,
    'word/styles.xml': STYLES,
    'word/_rels/document.xml.rels': rels,
  };
  const encoder = new TextEncoder();
  return zipStore(Object.entries(files).map(([name, xml]) => ({name, data: encoder.encode(xml)})));
}
