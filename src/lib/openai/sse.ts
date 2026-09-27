/**
 * Parser de Server-Sent Events.
 *
 * Recibe el cuerpo en trozos tal como llegan de la red —cortados en cualquier
 * sitio, también a mitad de línea— y entrega un evento por cada bloque
 * terminado en línea en blanco. Sigue la especificación de WHATWG en lo que
 * usan los proveedores de chat:
 *
 * - Líneas terminadas en LF, CRLF o CR, y un CRLF puede partirse entre dos
 *   trozos.
 * - Varias líneas `data:` en un mismo evento se unen con salto de línea.
 * - Las líneas que empiezan por `:` son comentarios. OpenRouter las usa como
 *   latido (`: OPENROUTER PROCESSING`) mientras el modelo no escribe.
 * - Un solo espacio tras los dos puntos no forma parte del valor.
 *
 * `id` y `retry` se ignoran: aquí no hay reconexión, un stream cortado es un
 * turno cortado.
 */

export interface SseEvent {
  /** Campo `event`; 'message' si no viene. */
  event: string;
  data: string;
}

export interface SseParser {
  push(chunk: string): void;
  /**
   * Fin del cuerpo. Un evento sin línea en blanco final se descarta, como
   * manda la especificación: puede ser un JSON a medias.
   */
  end(): void;
}

export function createSseParser(onEvent: (event: SseEvent) => void): SseParser {
  let buffer = '';
  /** El trozo anterior acabó en CR: si este empieza por LF, es el mismo fin. */
  let pendingCR = false;
  let eventName = '';
  let dataLines: string[] = [];

  const dispatch = () => {
    if (dataLines.length > 0) {
      onEvent({event: eventName || 'message', data: dataLines.join('\n')});
    }
    eventName = '';
    dataLines = [];
  };

  const processLine = (line: string) => {
    if (line === '') {
      dispatch();
      return;
    }
    if (line.charCodeAt(0) === 0x3a /* : */) {
      return; // Comentario.
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.charCodeAt(0) === 0x20 /* espacio */) {
      value = value.slice(1);
    }
    if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'event') {
      eventName = value;
    }
  };

  return {
    push(chunk: string) {
      let text = chunk;
      if (pendingCR && text.charCodeAt(0) === 0x0a /* \n */) {
        text = text.slice(1);
      }
      pendingCR = false;
      buffer += text;

      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const c = buffer.charCodeAt(i);
        if (c !== 0x0a && c !== 0x0d) {
          continue;
        }
        processLine(buffer.slice(start, i));
        if (c === 0x0d) {
          if (i + 1 < buffer.length) {
            if (buffer.charCodeAt(i + 1) === 0x0a) {
              i++;
            }
          } else {
            pendingCR = true;
          }
        }
        start = i + 1;
      }
      buffer = buffer.slice(start);
    },

    end() {
      buffer = '';
      pendingCR = false;
      eventName = '';
      dataLines = [];
    },
  };
}
