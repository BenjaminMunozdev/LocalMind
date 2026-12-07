/**
 * Texto del aviso de memoria, el mismo antes de cargar (selector) y después
 * (en el hilo), para que diga lo mismo en los dos sitios.
 */

const GiB = 1024 ** 3;

const gbLabel = (bytes: number) => `${(bytes / GiB).toFixed(1)} GB`;

export function memoryWarningText(shortfall: {
  needBytes: number;
  availBytes: number;
}): string {
  return (
    `puede no caber en memoria: necesita ~${gbLabel(shortfall.needBytes)} ` +
    `y hay ~${gbLabel(shortfall.availBytes)} libres. puede ir muy lento o ` +
    'cerrarse; cierra otras apps o usa una cuantización más chica'
  );
}
