/**
 * Transporte HTTP con cuerpo incremental.
 *
 * `fetch` en React Native no expone el cuerpo como stream, pero el
 * XMLHttpRequest sí lo entrega por trozos: en Android, con
 * `responseType: 'text'` y un listener de progreso, NetworkingModule lee el
 * cuerpo en un bucle y manda cada trozo a JS en cuanto llega
 * (readWithProgress, hasta 8 KB por trozo; un carácter UTF-8 partido entre
 * dos lo recompone ProgressiveStringDecoder). Con eso basta para SSE sin
 * ninguna dependencia.
 *
 * El cliente no habla con XMLHttpRequest directamente sino con esta interfaz,
 * para poder probarlo sin red.
 */

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface HttpHandlers {
  /** Estado y cabeceras, antes que ningún trozo del cuerpo. */
  onHead(status: number, header: (name: string) => string | null): void;
  /** Texto nuevo desde el último aviso. */
  onText(chunk: string): void;
}

export interface HttpCall {
  /**
   * 'complete' si el cuerpo llegó entero, 'aborted' si se llamó a abort().
   * Rechaza solo por fallo de red, y sin detalle: el mensaje que pone RN en
   * ese caso puede incluir la URL y no aporta nada al usuario.
   */
  done: Promise<'complete' | 'aborted'>;
  abort(): void;
}

export type Transport = (request: HttpRequest, handlers: HttpHandlers) => HttpCall;

export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

const HEADERS_RECEIVED = 2;

export const xhrTransport: Transport = (request, handlers) => {
  const xhr = new XMLHttpRequest();
  /** Cuánto de `responseText` se ha entregado ya: crece, no se reinicia. */
  let offset = 0;
  let headSent = false;
  let settled = false;

  const sendHead = () => {
    if (headSent) {
      return;
    }
    headSent = true;
    handlers.onHead(xhr.status, name => xhr.getResponseHeader(name));
  };

  const drain = () => {
    const text = xhr.responseText;
    if (text.length > offset) {
      const chunk = text.slice(offset);
      offset = text.length;
      handlers.onText(chunk);
    }
  };

  const done = new Promise<'complete' | 'aborted'>((resolve, reject) => {
    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };

    xhr.onreadystatechange = () => {
      if (xhr.readyState === HEADERS_RECEIVED) {
        sendHead();
      }
    };
    // El listener de progreso es lo que activa el modo incremental en RN.
    xhr.onprogress = () => {
      sendHead();
      drain();
    };
    xhr.onload = () => {
      sendHead();
      drain();
      settle(() => resolve('complete'));
    };
    // En un fallo de red RN sustituye el cuerpo por el mensaje de error: no
    // se lee `responseText` aquí.
    xhr.onerror = () => settle(() => reject(new NetworkError()));
    xhr.ontimeout = () => settle(() => reject(new NetworkError()));
    xhr.onabort = () => settle(() => resolve('aborted'));
  });

  xhr.open(request.method, request.url);
  xhr.responseType = 'text';
  for (const [name, value] of Object.entries(request.headers)) {
    xhr.setRequestHeader(name, value);
  }
  xhr.send(request.body ?? null);

  return {
    done,
    abort: () => {
      if (!settled) {
        xhr.abort();
      }
    },
  };
};
