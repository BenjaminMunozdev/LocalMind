/**
 * Separa un bloque `<think>…</think>` al principio del contenido.
 *
 * Los proveedores que parsean el razonamiento lo mandan aparte, en
 * `reasoning_content` o `reasoning`. Pero un modelo de razonamiento servido
 * sin ese parseo —DeepSeek-R1 o Qwen en un servidor que devuelve la salida
 * cruda, Ollama incluido— lo escribe dentro del contenido entre etiquetas, y
 * sin esto aparecería como respuesta.
 *
 * Solo cuenta si la respuesta EMPIEZA por la etiqueta, espacios aparte. Un
 * `<think>` en mitad de la respuesta es texto: el modelo puede estar
 * explicando precisamente estas etiquetas.
 *
 * Las etiquetas pueden llegar partidas entre dos trozos, así que se retiene lo
 * justo para decidir y nada más.
 */

const OPEN = '<think>';
const CLOSE = '</think>';

export interface ThinkOutput {
  content: string;
  reasoning: string;
}

export interface ThinkSplitter {
  push(text: string): ThinkOutput;
  /** Fin del stream: suelta lo retenido. */
  end(): ThinkOutput;
}

/** Longitud del sufijo de `text` que podría ser el inicio de `tag`. */
function partialTagSuffix(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (tag.startsWith(text.slice(-n))) {
      return n;
    }
  }
  return 0;
}

export function createThinkSplitter(): ThinkSplitter {
  let mode: 'start' | 'thinking' | 'content' = 'start';
  /** Lo que aún no se sabe si es etiqueta. */
  let held = '';
  /**
   * Tras cerrar el bloque, el espacio con que empieza la respuesta se descarta
   * aunque llegue en trozos posteriores: es el salto de línea que suele seguir
   * a la etiqueta, no respuesta.
   */
  let pendingTrim = false;

  const push = (text: string): ThinkOutput => {
    const out: ThinkOutput = {content: '', reasoning: ''};
    let input = held + text;
    held = '';

    if (mode === 'start') {
      const trimmed = input.trimStart();
      if (trimmed.length < OPEN.length && OPEN.startsWith(trimmed)) {
        // Todavía puede ser la etiqueta: se espera al siguiente trozo.
        held = input;
        return out;
      }
      if (!trimmed.startsWith(OPEN)) {
        mode = 'content';
        out.content = input;
        return out;
      }
      mode = 'thinking';
      input = trimmed.slice(OPEN.length);
    }

    if (mode === 'thinking') {
      const close = input.indexOf(CLOSE);
      if (close === -1) {
        const keep = partialTagSuffix(input, CLOSE);
        out.reasoning = input.slice(0, input.length - keep);
        held = input.slice(input.length - keep);
        return out;
      }
      out.reasoning = input.slice(0, close);
      mode = 'content';
      pendingTrim = true;
      input = input.slice(close + CLOSE.length);
    }

    if (pendingTrim) {
      input = input.trimStart();
      if (input === '') {
        return out;
      }
      pendingTrim = false;
    }
    out.content += input;
    return out;
  };

  return {
    push,
    end() {
      const rest = held;
      held = '';
      if (rest === '') {
        return {content: '', reasoning: ''};
      }
      if (mode === 'thinking') {
        // Stream cortado dentro del bloque: lo retenido era razonamiento.
        return {content: '', reasoning: rest};
      }
      // 'start' con algo como "<th" y nada más: era texto.
      return {content: rest, reasoning: ''};
    },
  };
}
