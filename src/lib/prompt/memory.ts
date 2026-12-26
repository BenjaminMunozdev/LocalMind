/**
 * prompt/memory
 *
 * La memoria del usuario como texto para el system prompt. Va al final del
 * prompt, sea el de fábrica o uno propio, así que no depende de que el
 * usuario deje un hueco para ella.
 */

import type {Memory, MemoryRefusal} from '../storage';
import {tr} from '../i18n';
import {appNotice} from '../segments';

/** Lo que el turno necesita: el texto y si el modelo puede guardar. */
export interface MemoryForTurn {
  prompt: string;
  canSave: boolean;
}

/**
 * Con ejemplo: Gemma 4 E2B solo guardaba si se le pedía «recuerda…»; un dato
 * dicho al pasar («me llamo…») lo contestaba sin guardarlo.
 */
export const REMEMBER_INSTRUCTION =
  'Cuando el usuario diga su nombre, dónde vive, a qué se dedica o cómo quiere ' +
  'que le respondas, o te pida recordar algo, guárdalo escribiendo en una línea ' +
  'aparte [RECORDAR: el dato]. Ejemplo: si dice «me llamo Ana y soy médica», ' +
  'escribe [RECORDAR: se llama Ana] y [RECORDAR: es médica], y después responde. ' +
  'No guardes lo que ya está en la memoria, ni claves, contraseñas o datos de otras personas.';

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
    return appNotice(tr('memoria.guardado_en_memoria', {dato: fact}));
  }
  if (refusal === 'lleno') {
    return appNotice(tr('memoria.la_memoria_esta_llena_no', {dato: fact}));
  }
  return '';
}
