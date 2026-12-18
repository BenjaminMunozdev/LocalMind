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

/* ─── Píldora de modelo cargado ─── */

/** Lo que dice la píldora: el modelo sin extensión, el motor y el dispositivo. */
export interface LoadedModel {
  model: string;
  engine: 'LiteRT' | 'llama.cpp';
  device: 'gpu' | 'cpu';
}

function stripExtension(name: string): string {
  return name.replace(/\.(gguf|litertlm)$/i, '');
}

/** El modelo recién cargado, para la píldora. */
export function loadedModel(llm: {
  modelName: string | null;
  gpuEnabled: boolean;
  localRuntime: 'llama' | 'litert' | null;
}): LoadedModel {
  const name = llm.modelName ?? '';
  const litert =
    llm.localRuntime === 'litert' ||
    (llm.localRuntime === null && /\.litertlm$/i.test(name));
  return {
    model: stripExtension(name),
    engine: litert ? 'LiteRT' : 'llama.cpp',
    device: llm.gpuEnabled ? 'gpu' : 'cpu',
  };
}

/**
 * Lo que salió mal al cargar, una línea por cosa: van bajo la píldora, como
 * texto, porque la píldora solo dice dónde corre.
 */
export function loadNotes(llm: {
  gpuEnabled: boolean;
  gpuError: string | null;
  visionError?: string | null;
}): string[] {
  const notes: string[] = [];
  if (!llm.gpuEnabled && llm.gpuError) {
    notes.push(`la GPU falló: ${shortReason(llm.gpuError)}`);
  }
  if (llm.visionError) {
    notes.push(`sin imágenes: el lector falló: ${shortReason(llm.visionError)}`);
  }
  return notes;
}

export function loadedPillText(m: LoadedModel): string {
  return `${m.model} · ${m.engine} · ${m.device}`;
}

/** Valida lo guardado: una conversación de otra versión no debe tumbar el render. */
export function isLoadedModel(value: unknown): value is LoadedModel {
  const m = value as Partial<LoadedModel> | null;
  return (
    typeof m === 'object' &&
    m !== null &&
    typeof m.model === 'string' &&
    (m.engine === 'LiteRT' || m.engine === 'llama.cpp') &&
    (m.device === 'gpu' || m.device === 'cpu')
  );
}

/**
 * Los avisos de carga guardados antes de la píldora solo tienen el texto
 * («modelo cargado · x.gguf · cpu · lee imágenes»): se leen de ahí, para que
 * las conversaciones viejas también la muestren.
 */
export function parseLoadedText(
  text: string,
): {loaded: LoadedModel; notes: string[]} | null {
  const parts = text.split(' · ');
  if (parts[0] !== 'modelo cargado' || parts.length < 2) {
    return null;
  }
  const name = parts[1];
  const rest = parts.slice(2);
  const litert = rest.includes('LiteRT') || /\.litertlm$/i.test(name);
  const notes: string[] = [];
  for (const part of rest) {
    const gpu = part.match(/^cpu \(la GPU falló: (.*)\)$/);
    if (gpu) {
      notes.push(`la GPU falló: ${gpu[1]}`);
    }
    const vision = part.match(/^sin imágenes \(el lector falló: (.*)\)$/);
    if (vision) {
      notes.push(`sin imágenes: el lector falló: ${vision[1]}`);
    }
  }
  return {
    loaded: {
      model: stripExtension(name),
      engine: litert ? 'LiteRT' : 'llama.cpp',
      device: rest.includes('gpu') ? 'gpu' : 'cpu',
    },
    notes,
  };
}
