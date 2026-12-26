/**
 * Una respuesta a una página HTML para imprimir o guardar como PDF con el
 * «imprimir» de Android. Mismo recorrido que el .docx: el modelo escribe
 * markdown y esto lo arma con etiquetas fijas, todo escapado.
 */

import {NativeModules} from 'react-native';
import {splitBlocks, type MdBlock} from '../markdown/blocks';
import {splitSegments, type Span} from '../segments';
import {escapeXml} from './table';

const CSS = `
@page { margin: 2cm; }
body { font-family: sans-serif; font-size: 11pt; line-height: 1.45; color: #111; }
h1 { font-size: 18pt; } h2 { font-size: 15pt; } h3 { font-size: 13pt; }
h1, h2, h3, h4, h5, h6 { margin: 1em 0 0.4em; page-break-after: avoid; }
p { margin: 0 0 0.6em; }
.li { margin: 0 0 0.25em; text-indent: -1.2em; }
blockquote { margin: 0 0 0.6em 1.5em; font-style: italic; color: #555; }
table { border-collapse: collapse; margin: 0 0 0.8em; }
th, td { border: 1px solid #999; padding: 4px 8px; vertical-align: top; }
th { background: #eee; }
tr { page-break-inside: avoid; }
code, pre { font-family: monospace; background: #f2f2f2; }
pre { padding: 8px; white-space: pre-wrap; font-size: 9.5pt; }
.math { text-align: center; font-style: italic; }
a { color: #0563c1; }
`;

function spans(list: Span[]): string {
  return list
    .map(span => {
      const text = escapeXml(span.kind === 'math' ? span.text ?? span.tex : span.text);
      switch (span.kind) {
        case 'strong':
          return `<b>${text}</b>`;
        case 'em':
          return `<i>${text}</i>`;
        case 'strike':
          return `<s>${text}</s>`;
        case 'code':
          return `<code>${text}</code>`;
        case 'math':
          return `<i>${text}</i>`;
        case 'link':
          return `<a href="${escapeXml(span.url)}">${text}</a>`;
        default:
          return text;
      }
    })
    .join('');
}

function block(b: MdBlock): string {
  switch (b.kind) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, b.level));
      return `<h${level}>${spans(b.spans)}</h${level}>`;
    }
    case 'paragraph':
      return `<p>${spans(b.spans)}</p>`;
    case 'quote':
      return `<blockquote>${spans(b.spans)}</blockquote>`;
    case 'rule':
      return '<hr>';
    case 'math':
      return `<p class="math">${escapeXml(b.text ?? b.tex)}</p>`;
    case 'table': {
      const cell = (tag: string, i: number, content: Span[]) =>
        `<${tag} style="text-align:${b.align[i] ?? 'left'}">${spans(content)}</${tag}>`;
      return (
        '<table><thead><tr>' +
        b.header.map((c, i) => cell('th', i, c)).join('') +
        '</tr></thead><tbody>' +
        b.rows.map(row => `<tr>${row.map((c, i) => cell('td', i, c)).join('')}</tr>`).join('') +
        '</tbody></table>'
      );
    }
    case 'list':
      // Como en el .docx: cada punto un párrafo con su marca y su sangría.
      return b.items
        .map(item => {
          const mark =
            item.checked !== null ? (item.checked ? '☑ ' : '☐ ') : item.number !== null ? `${item.number}. ` : '• ';
          return `<p class="li" style="margin-left:${1.2 * (item.depth + 1)}em">${escapeXml(mark)}${spans(item.spans)}</p>`;
        })
        .join('');
  }
}

/** La respuesta entera como página, con sus avisos de la app fuera. */
export function toHtml(text: string, title: string): string {
  const parts: string[] = [];
  for (const segment of splitSegments(text)) {
    if (segment.kind === 'code') {
      parts.push(`<pre>${escapeXml(segment.code)}</pre>`);
    } else if (segment.kind === 'text') {
      parts.push(...splitBlocks(segment.text).map(block));
    }
  }
  return (
    '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
    `<title>${escapeXml(title)}</title><style>${CSS}</style></head>` +
    `<body>${parts.join('\n')}</body></html>`
  );
}

interface PrintNative {
  printHtml(html: string, jobName: string): Promise<boolean>;
}

const native = (NativeModules.LocalMindPrint as PrintNative | undefined) ?? null;

/**
 * Abre el diálogo de impresión de Android con la respuesta; ahí el usuario
 * elige «Guardar como PDF». `name` es el nombre que propone, sin extensión.
 * False si no se pudo abrir.
 */
export async function printAnswer(text: string, name: string): Promise<boolean> {
  if (!native) {
    return false;
  }
  try {
    await native.printHtml(toHtml(text, name), name);
    console.info(`[exportar] pdf · impresión abierta · ${text.length} car.`);
    return true;
  } catch (e) {
    console.warn(`[exportar] pdf: ${String(e)}`);
    return false;
  }
}
