/**
 * Transporte sobre XMLHttpRequest.
 *
 * El falso imita lo que hace el de React Native 0.86: `responseText` crece con
 * cada trozo antes de disparar `progress`; en un fallo de red el cuerpo pasa
 * a ser el mensaje de error; al abortar se dispara `abort` y no `error`.
 *
 * @format
 */

import {NetworkError, xhrTransport} from '../src/lib/openai/transport';

class FakeXhr {
  static last: FakeXhr;
  readyState = 0;
  status = 0;
  responseType = '';
  responseText = '';
  method = '';
  url = '';
  sentBody: unknown;
  requestHeaders: Record<string, string> = {};
  responseHeaders: Record<string, string> = {};
  aborted = false;

  onreadystatechange: (() => void) | null = null;
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.requestHeaders[name] = value;
  }
  getResponseHeader(name: string) {
    return this.responseHeaders[name.toLowerCase()] ?? null;
  }
  send(body: unknown) {
    this.sentBody = body;
  }
  abort() {
    this.aborted = true;
    this.readyState = 4;
    this.onreadystatechange?.();
    this.onabort?.();
  }

  /* Lado servidor */
  head(status: number, headers: Record<string, string> = {}) {
    this.status = status;
    this.responseHeaders = headers;
    this.readyState = 2;
    this.onreadystatechange?.();
  }
  chunk(text: string) {
    this.responseText += text;
    this.readyState = 3;
    this.onreadystatechange?.();
    this.onprogress?.();
  }
  finish() {
    this.readyState = 4;
    this.onreadystatechange?.();
    this.onload?.();
  }
  fail(message: string) {
    this.responseText = message;
    this.readyState = 4;
    this.onreadystatechange?.();
    this.onerror?.();
  }
}

const realXhr = global.XMLHttpRequest;
beforeAll(() => {
  (global as any).XMLHttpRequest = FakeXhr;
});
afterAll(() => {
  (global as any).XMLHttpRequest = realXhr;
});

function start() {
  const events: string[] = [];
  const call = xhrTransport(
    {
      method: 'POST',
      url: 'https://api.example.com/v1/chat/completions',
      headers: {Authorization: 'Bearer k', 'Content-Type': 'application/json'},
      body: '{"a":1}',
    },
    {
      onHead: (status, header) => events.push(`head ${status} ${header('X-Id')}`),
      onText: text => events.push(`text ${text}`),
    },
  );
  return {call, events, xhr: FakeXhr.last};
}

describe('transporte XHR', () => {
  it('abre en modo texto, con cabeceras y cuerpo', () => {
    const {xhr} = start();
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('https://api.example.com/v1/chat/completions');
    expect(xhr.responseType).toBe('text');
    expect(xhr.requestHeaders).toEqual({
      Authorization: 'Bearer k',
      'Content-Type': 'application/json',
    });
    expect(xhr.sentBody).toBe('{"a":1}');
    // Sin listener de progreso RN no entrega el cuerpo por trozos.
    expect(xhr.onprogress).not.toBeNull();
  });

  it('entrega la cabecera una vez y cada trozo solo con lo nuevo', async () => {
    const {call, events, xhr} = start();
    xhr.head(200, {'x-id': '7'});
    xhr.chunk('data: a\n');
    xhr.chunk('\ndata: b\n\n');
    xhr.finish();
    await expect(call.done).resolves.toBe('complete');
    expect(events).toEqual(['head 200 7', 'text data: a\n', 'text \ndata: b\n\n']);
  });

  it('en un fallo de red rechaza sin entregar el mensaje de RN como cuerpo', async () => {
    const {call, events, xhr} = start();
    xhr.head(200);
    xhr.chunk('data: a\n\n');
    xhr.fail('Failed to connect to api.example.com/1.2.3.4');
    await expect(call.done).rejects.toBeInstanceOf(NetworkError);
    expect(events.join()).not.toContain('Failed to connect');
  });

  it('abortar resuelve como abortado', async () => {
    const {call, xhr} = start();
    xhr.head(200);
    call.abort();
    await expect(call.done).resolves.toBe('aborted');
    expect(xhr.aborted).toBe(true);
  });

  it('abortar después de terminar no hace nada', async () => {
    const {call, xhr} = start();
    xhr.head(200);
    xhr.finish();
    await call.done;
    call.abort();
    expect(xhr.aborted).toBe(false);
  });
});
