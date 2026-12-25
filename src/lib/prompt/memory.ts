/**
 * prompt/memory
 *
 * La memoria del usuario como texto para el system prompt. Va al final del
 * prompt, sea el de fábrica o uno propio, así que no depende de que el
 * usuario deje un hueco para ella.
 */

import type {Memory, MemoryRefusal} from '../storage';

/** Lo que el turno necesita: el texto y si el modelo puede guardar. */
export interface MemoryForTurn {
  prompt: string;
  canSave: boolean;
}

export const REMEMBER_INSTRUCTION =
  'Si el usuario te cuenta un dato duradero sobre él que servirá en otras ' +
  'conversaciones (su nombre, a qué se dedica, cómo quiere que le respondas) ' +
  'o te pide que recuerdes algo, escribe [RECORDAR: el dato] en una línea ' +
  'aparte, una vez por dato. No guardes claves, contraseñas ni datos de otras personas.';

/**
 * La memoria para un turno, o null si no va: apagada, o un remoto sin
 * permiso. Un remoto sin permiso tampoco recibe la instrucción de guardar.
 */
export function memoryForTurn(memory: Memory, remote: boolean): MemoryForTurn | null {
  if (!memory.enabled || (remote && !memory.remote)) {
    return null;
  }
  const lines: string[] = [];
  if (memory.items.length > 0) {
    lines.push(
      'Memoria (datos del usuario guardados en conversaciones anteriores; tenlos en cuenta sin repetirlos):',
      ...memory.items.map(i => `- ${i.text}`),
    );
  }
  if (memory.autoSave) {
    lines.push(REMEMBER_INSTRUCTION);
  }
  return lines.length > 0 ? {prompt: lines.join('\n'), canSave: memory.autoSave} : null;
}

/**
 * El aviso en la respuesta cuando el modelo guarda un dato. Lo escribe la
 * app, como los de búsqueda: así el usuario sabe qué se guardó y puede
 * borrarlo. Un dato repetido no avisa nada.
 */
export function rememberNotice(refusal: MemoryRefusal | null, fact: string): string {
  if (refusal === null) {
    return `\n> [guardado en memoria: ${fact}]\n`;
  }
  if (refusal === 'lleno') {
    return `\n> [la memoria está llena: no se guardó «${fact}». bórrale algo en ajustes]\n`;
  }
  return '';
}
