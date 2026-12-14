/**
 * Partidor mínimo del markdown de las respuestas.
 *
 * El diseño renderiza los bloques de código como franja llena con numeración,
 * así que hace falta saber dónde empiezan y acaban. Separa ```lang … ```, los
 * avisos de la app («> [Buscando información web...]») y, dentro de la prosa,
 * negrita, cursiva y código en línea. Nada de listas, títulos ni enlaces.
 */

export type Segment =
  | {kind: 'text'; text: string}
  | {kind: 'code'; lang: string; code: string}
  /** Aviso que la app escribe en la respuesta (ver search/notices). */
  | {kind: 'notice'; text: string};

const FENCE = /^[ \t]*```([^\n]*)$/;

/** Una línea entera con la forma de los avisos: «> [texto]». */
const NOTICE = /^> \[(.+)\]$/;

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
  | {kind: 'strong' | 'em' | 'code'; text: string};

/**
 * Código en línea, **negrita** y *cursiva*, en ese orden de prioridad. La
 * marca no puede abrir ni cerrar con un espacio, así que «2 * 3 * 4» y un
 * «**» suelto se quedan como están. Una marca sin cerrar (el streaming va por
 * la mitad) también queda literal hasta que llega su cierre. El guion bajo no
 * cuenta: rompería nombres_como_este.
 */
const INLINE = /`([^`\n]+)`|\*\*(\S(?:[^\n]*?\S)?)\*\*|\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g;

/** Divide la prosa en tramos con su estilo. */
export function splitInline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) {
      spans.push({kind: 'plain', text: text.slice(last, at)});
    }
    if (m[1] !== undefined) {
      spans.push({kind: 'code', text: m[1]});
    } else if (m[2] !== undefined) {
      spans.push({kind: 'strong', text: m[2]});
    } else {
      spans.push({kind: 'em', text: m[3]});
    }
    last = at + m[0].length;
  }
  if (last < text.length) {
    spans.push({kind: 'plain', text: text.slice(last)});
  }
  return spans;
}
