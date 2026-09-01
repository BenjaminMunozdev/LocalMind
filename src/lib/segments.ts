/**
 * Partidor mínimo de vallas de código.
 *
 * El diseño renderiza los bloques de código como franja llena con numeración,
 * así que hace falta saber dónde empiezan y acaban. No es un parser de
 * markdown: solo separa ```lang … ``` del resto. Nada de negritas, listas ni
 * enlaces, que el diseño tampoco define.
 */

export type Segment =
  | {kind: 'text'; text: string}
  | {kind: 'code'; lang: string; code: string};

const FENCE = /^[ \t]*```([^\n]*)$/;

/**
 * Divide un texto en segmentos de prosa y de código.
 *
 * Una valla sin cerrar se trata como código hasta el final: durante el
 * streaming el bloque llega a medias y debe verse ya como bloque, no como
 * prosa que salta a bloque al cerrarse.
 */
export function splitSegments(text: string): Segment[] {
  if (!text.includes('```')) {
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
