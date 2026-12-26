/**
 * Cuando el usuario pide un archivo («hazme un word con…»): qué formato pide,
 * la instrucción que recibe el modelo y el nombre que propone el diálogo.
 */

import type {ChatMessage} from '../chat/types';

export type AnswerFormat = 'docx' | 'xlsx' | 'pdf';

// Con artículo o preposición delante («un word», «en excel», «a pdf»): así
// «resume este pdf» o «esta planilla», sobre un adjunto, no cuentan. Y
// «documento» solo tampoco: se confundiría con los documentos adjuntos.
const ASK = String.raw`\b(?:un|una|en|a|como)\s+(?:(?:archivo|documento)\s+(?:de\s+|en\s+)?)?\.?`;
const PDF = new RegExp(`${ASK}pdf\\b`, 'i');
const DOCX = new RegExp(`${ASK}(?:word|docx)\\b`, 'i');
const XLSX = new RegExp(`${ASK}(?:excel|xlsx|planilla|hoja de c[aá]lculo)\\b`, 'i');

/** El formato que pide el mensaje, o null. Si nombra varios: pdf, Word, Excel. */
export function fileRequest(text: string): AnswerFormat | null {
  return PDF.test(text) ? 'pdf' : DOCX.test(text) ? 'docx' : XLSX.test(text) ? 'xlsx' : null;
}

const NOTES: Record<AnswerFormat, string> = {
  docx:
    'La app convierte tu respuesta en un archivo Word que el usuario guarda. ' +
    'Escribe solo el contenido del documento, empezando por un título con #, ' +
    'y usa subtítulos, listas y tablas en markdown. ' +
    'No expliques cómo copiarlo a Word ni digas que no puedes crear archivos.',
  pdf:
    'La app convierte tu respuesta en un archivo PDF que el usuario guarda. ' +
    'Escribe solo el contenido del documento, empezando por un título con #, ' +
    'y usa subtítulos, listas y tablas en markdown. ' +
    'No expliques cómo convertirlo a PDF ni digas que no puedes crear archivos.',
  xlsx:
    'La app convierte las tablas de tu respuesta en una planilla Excel que el usuario guarda. ' +
    'Pon los datos en tablas markdown, con encabezados, una tabla por hoja. ' +
    'Si el usuario no dio los datos, usa cifras de ejemplo realistas, nunca marcadores como $X,XXX. ' +
    // Así cada cifra queda como número en Excel: «1.300» es ambiguo y queda como texto.
    'Escribe los números sin separador de miles ni símbolo de moneda, con punto decimal (1300, 45.5), ' +
    'y pon la moneda en el encabezado de la columna. ' +
    'No expliques cómo copiarlo a Excel ni digas que no puedes crear archivos.',
};

/**
 * Añade la instrucción al mensaje de este turno, solo en lo que viaja: en el
 * historial no queda, y los turnos siguientes no la arrastran.
 */
export function withFileNote(messages: ChatMessage[], text: string, format: AnswerFormat): ChatMessage[] {
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user' && typeof m.content === 'string') {
      if (m.content.endsWith(text)) {
        at = i;
        break;
      }
      if (at < 0) {
        at = i;
      }
    }
  }
  if (at < 0) {
    return messages;
  }
  return messages.map((m, i) =>
    i === at ? {...m, content: `${m.content}\n\n(${NOTES[format]})`} : m,
  );
}

/** «informe-de-ventas-2026»: el primer título del texto, o null si no tiene. */
export function titleSlug(text: string): string | null {
  const heading = /^#{1,6}\s+(.+)$/m.exec(text)?.[1];
  if (!heading) {
    return null;
  }
  const slug = heading
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return slug || null;
}
