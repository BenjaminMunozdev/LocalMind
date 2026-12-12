/**
 * Avisos al terminar de cargar un modelo local: con qué motor, si en GPU o en
 * CPU y, si la GPU falló, por qué.
 */

/** Largo máximo del motivo: el error nativo puede ser una traza entera. */
const MAX_REASON = 80;

function shortReason(reason: string): string {
  const line = reason.split('\n')[0].trim();
  return line.length > MAX_REASON ? `${line.slice(0, MAX_REASON - 1)}…` : line;
}

export function loadedText(llm: {
  modelName: string | null;
  gpuEnabled: boolean;
  gpuError: string | null;
  localRuntime: 'llama' | 'litert' | null;
  acceptsImages?: boolean;
  visionError?: string | null;
}): string {
  const parts = [`modelo cargado · ${llm.modelName}`];
  if (llm.localRuntime === 'litert') {
    parts.push('LiteRT');
  }
  if (llm.gpuEnabled) {
    parts.push('gpu');
  } else if (llm.gpuError) {
    parts.push(`cpu (la GPU falló: ${shortReason(llm.gpuError)})`);
  } else {
    parts.push('cpu');
  }
  if (llm.acceptsImages) {
    parts.push('lee imágenes');
  } else if (llm.visionError) {
    parts.push(`sin imágenes (el lector falló: ${shortReason(llm.visionError)})`);
  }
  return parts.join(' · ');
}

/**
 * Modo reducido: la carga anterior de este archivo cerró la app. En llama.rn
 * se baja el contexto y se apaga la GPU; en LiteRT-LM solo la GPU, porque la
 * ventana ya se reserva entera y con la del usuario.
 */
export function reducedLoadText(runtime: 'llama' | 'litert' | null): string {
  return runtime === 'litert'
    ? 'modo reducido: la carga anterior de este modelo cerró la app, ' +
        'así que ahora va en CPU'
    : 'modo reducido: la carga anterior de este modelo cerró la app, ' +
        'así que ahora usa menos contexto y no usa la GPU';
}
