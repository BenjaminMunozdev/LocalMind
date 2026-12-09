/**
 * Una petición con tope de tiempo que nunca lanza: o el estado y el cuerpo, o
 * un motivo legible. La usan la búsqueda y la lectura de páginas.
 */

/** Por petición: sin respuesta en este tiempo se pasa a la siguiente fuente. */
export const TIMEOUT_MS = 10_000;

export async function fetchText(
  url: string,
  init: RequestInit,
  timeoutMs: number = TIMEOUT_MS,
): Promise<{status: number; text: string} | {error: string}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {...init, signal: controller.signal});
    return {status: resp.status, text: await resp.text()};
  } catch {
    return {
      error: controller.signal.aborted
        ? 'el buscador no respondió a tiempo'
        : 'no hay conexión a internet',
    };
  } finally {
    clearTimeout(timer);
  }
}
