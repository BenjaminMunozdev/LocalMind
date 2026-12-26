/**
 * You.com sin clave, por su servidor MCP gratuito (api.you.com/mcp/free).
 *
 * Es la vía sin clave que documenta You.com: `you-search` para buscar y
 * `you-extract` para leer una página entera, con un cupo de 100 consultas al
 * día y "para evaluación". No hace falta abrir sesión: cada llamada es un
 * JSON-RPC `tools/call` suelto y la respuesta llega como un evento SSE.
 *
 * Medido el 9 de diciembre de 2026 desde una IP móvil compartida: la lectura
 * de páginas respondió siempre, la búsqueda solo la mitad de las veces ("Rate
 * limited"). Por eso es una fuente más de la cadena y nunca la única.
 */

import {fetchText} from '../http';
import {tr} from '../i18n';

const ENDPOINT = 'https://api.you.com/mcp/free';

export type YouCall =
  | {ok: true; text: string}
  /** `detail` es solo para el registro. */
  | {ok: false; reason: string; detail?: string};

/** El mensaje JSON-RPC con la respuesta, venga como JSON o como SSE. */
function rpcResponse(body: string): any {
  const candidates = [body, ...body.split('\n').filter(l => l.startsWith('data:'))];
  for (const raw of candidates) {
    try {
      const msg = JSON.parse(raw.replace(/^data:\s*/, ''));
      if (msg && typeof msg === 'object' && ('result' in msg || 'error' in msg)) {
        return msg;
      }
    } catch {
      // Una línea que no es JSON: la siguiente.
    }
  }
  return null;
}

/** Llama a una herramienta del servidor y devuelve su texto. Nunca lanza. */
export async function callYou(
  tool: 'you-search' | 'you-extract',
  args: Record<string, unknown>,
  timeoutMs?: number,
): Promise<YouCall> {
  const resp = await fetchText(
    ENDPOINT,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {name: tool, arguments: args},
      }),
    },
    timeoutMs,
  );
  if ('error' in resp) {
    return {ok: false, reason: resp.error};
  }
  if (resp.status === 429) {
    return {ok: false, reason: tr('busqueda.you_com_limito_las_consultas')};
  }
  if (resp.status < 200 || resp.status >= 300) {
    return {ok: false, reason: tr('busqueda.you_com_respondio', {estado: resp.status})};
  }
  const msg = rpcResponse(resp.text);
  if (!msg) {
    return {
      ok: false,
      reason: tr('busqueda.you_com_devolvio_algo_que'),
      detail: `HTTP ${resp.status}, ${resp.text.length} car.`,
    };
  }
  const text = msg.result?.content?.find?.((c: any) => c?.type === 'text')?.text;
  if (msg.error || msg.result?.isError || typeof text !== 'string') {
    const said = String(text ?? msg.error?.message ?? '');
    return /rate limit/i.test(said)
      ? {ok: false, reason: tr('busqueda.you_com_limito_las_consultas')}
      : {ok: false, reason: tr('busqueda.you_com_devolvio_un_error'), detail: said.slice(0, 200)};
  }
  return {ok: true, text};
}
