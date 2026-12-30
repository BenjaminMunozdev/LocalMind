/**
 * Partidor mínimo del markdown de las respuestas.
 *
 * El diseño renderiza los bloques de código como franja llena con numeración,
 * así que hace falta saber dónde empiezan y acaban. Separa ```lang … ```, los
 * avisos de la app («> [Buscando información web...]») y, dentro de la prosa,
 * negrita, cursiva y código en línea. Los bloques de la prosa (títulos,
 * listas, tablas) los parte markdown/blocks.ts.
 */

import {texToText} from './markdown/latex';

export type Segment =
  | {kind: 'text'; text: string}
  | {kind: 'code'; lang: string; code: string}
  /** Aviso que la app escribe en la respuesta (ver search/notices). */
  | {kind: 'notice'; text: string};

const FENCE = /^[ \t]*```([^\n]*)$/;

/** Una línea entera con la forma de los avisos: «> [texto]». */
const NOTICE = /^> \[(.+)\]$/;

/** El marco con que la app escribe un aviso dentro de la respuesta. */
export function appNotice(text: string): string {
  return `\n> [${text}]\n`;
}

/**
 * Divide un texto en segmentos de prosa y de código.
 *
 * Una valla sin cerrar se trata como código hasta el final: durante el
 * streaming el bloque llega a medias y debe verse ya como bloque, no como
 * prosa que salta a bloque al cerrarse.
 */
export function splitSegments(text: string): Segment[] {
  if (!text.includes('```') && !text.includes('> [')) {
    return text ? [{kind: 'text', text}] : [];
  }

  const segments: Segment[] = [];
  const lines = text.split('\n');

  let mode: 'text' | 'code' = 'text';
  let lang = '';
  let buffer: string[] = [];

  const flush = () => {
    if (mode === 'code') {
      segments.push({kind: 'code', lang, code: buffer.join('\n')});
    } else if (buffer.length) {
      const joined = buffer.join('\n');
      if (joined.trim()) {
        segments.push({kind: 'text', text: joined});
      }
    }
    buffer = [];
  };

  for (const line of lines) {
    const notice = mode === 'text' ? NOTICE.exec(line) : null;
    if (notice) {
      flush();
      segments.push({kind: 'notice', text: notice[1]});
      continue;
    }
    const fence = FENCE.exec(line);
    if (!fence) {
      buffer.push(line);
      continue;
    }
    if (mode === 'text') {
      flush();
      mode = 'code';
      lang = fence[1].trim();
    } else {
      flush();
      mode = 'text';
      lang = '';
    }
  }
  flush();

  return segments;
}

export type Span =
  | {kind: 'plain'; text: string}
  | {kind: 'strong' | 'em' | 'code' | 'strike'; text: string}
  /** Enlace [texto](url) o una dirección suelta. */
  | {kind: 'link'; text: string; url: string}
  /**
   * Fórmula $…$ o \(…\): `text` es la versión en Unicode, o null si trae algo
   * que no se sabe escribir (entonces se muestra `tex` tal cual).
   */
  | {kind: 'math'; tex: string; text: string | null};

/**
 * Lo que se reconoce dentro de la prosa, en este orden de prioridad:
 *
 * 1. Código en línea: lo de dentro no se interpreta.
 * 2. Fórmulas: \(…\) y $…$. El $ que abre va pegado a lo que sigue y el que
 *    cierra, a lo que precede, y no lo sigue una cifra: así «cuesta $5 y
 *    $10» se queda como está.
 * 3. Escapes: \* \$ \_ … se quedan como el signo.
 * 4. Enlaces [texto](url) y direcciones sueltas http(s)://…
 * 5. **Negrita**, ~~tachado~~ y *cursiva*. La marca no abre ni cierra con un
 *    espacio, así que «2 * 3 * 4» y un «**» suelto se quedan como están. El
 *    guion bajo no cuenta: rompería nombres_como_este.
 *
 * Una marca sin cerrar (el streaming va por la mitad) queda literal hasta
 * que llega su cierre.
 */
const INLINE = new RegExp(
  [
    /`([^`\n]+)`/.source,
    /\\\((.+?)\\\)/.source,
    /\$([^\s$](?:[^$\n]*?[^\s$\\])?)\$(?!\d)/.source,
    /\\([\\`*_$~|#[\]])/.source,
    /\[([^\]\n]+)\]\(<?((?:https?:\/\/|mailto:)[^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)>?\)/
      .source,
    /(https?:\/\/[^\s<>()[\]]*(?:\([^\s<>()]*\)[^\s<>()[\]]*)*[^\s<>()[\].,;:!?'"»”)])/
      .source,
    /\*\*(\S(?:[^\n]*?\S)?)\*\*/.source,
    /~~(\S(?:[^\n]*?\S)?)~~/.source,
    /\*([^\s*](?:[^*\n]*?[^\s*])?)\*/.source,
  ].join('|'),
  'g',
);

/** El texto de un enlace, sin las marcas de estilo que traiga dentro. */
function linkText(text: string): string {
  return text.replace(/\*\*|__|`|~~/g, '');
}

/** Los escapes dentro de negrita, tachado y cursiva: «**\$5**» es «$5». */
const unescape = (text: string) => text.replace(/\\([\\`*_$~|#[\]])/g, '$1');

/** Divide la prosa en tramos con su estilo. */
export function splitInline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  const plain = (value: string) => {
    const prev = spans[spans.length - 1];
    if (prev?.kind === 'plain') {
      prev.text += value;
    } else {
      spans.push({kind: 'plain', text: value});
    }
  };
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) {
      plain(text.slice(last, at));
    }
    const [, code, parenMath, dollarMath, escaped, label, href, bare, strong, strike, em] = m;
    if (code !== undefined) {
      spans.push({kind: 'code', text: code});
    } else if (parenMath !== undefined || dollarMath !== undefined) {
      const tex = (parenMath ?? dollarMath).trim();
      spans.push({kind: 'math', tex, text: texToText(tex)});
    } else if (escaped !== undefined) {
      plain(escaped);
    } else if (label !== undefined) {
      spans.push({kind: 'link', text: linkText(label), url: href});
    } else if (bare !== undefined) {
      spans.push({kind: 'link', text: bare, url: bare});
    } else if (strong !== undefined) {
      spans.push({kind: 'strong', text: unescape(strong)});
    } else if (strike !== undefined) {
      spans.push({kind: 'strike', text: unescape(strike)});
    } else {
      spans.push({kind: 'em', text: unescape(em)});
    }
    last = at + m[0].length;
  }
  if (last < text.length) {
    plain(text.slice(last));
  }
  return spans;
}
