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

/**
 * Un .litertlm grande en GPU: cabe, pero deja al teléfono sin reserva (ver
 * GPU_STRAIN_FRACTION). Si el archivo es «-gpu», no hay CPU que ofrecer.
 */
export function gpuStrainText(needBytes: number, gpuOnly: boolean): string {
  return (
    `necesita ~${gbLabel(needBytes)}. en GPU este modelo deja al teléfono sin ` +
    'reserva: otras apps se cerrarán y el sistema puede trabarse.' +
    (gpuOnly
      ? ' este archivo solo corre en GPU; la versión genérica (sin "-gpu") ' +
        'puede ir en CPU.'
      : ' en CPU va más lento, pero estable.')
  );
}

/**
 * No cabe en lo libre pero sí cabría cerrando otras apps. LocalMind no puede
 * cerrarlas (desde Android 14 ninguna app puede): lo hace el usuario desde
 * recientes, o el sistema por su cuenta durante la carga, a veces tarde.
 */
export function closeAppsText(
  shortfall: {needBytes: number; availBytes: number},
  litert: boolean,
): string {
  return (
    `necesita ~${gbLabel(shortfall.needBytes)} y hay ~${gbLabel(shortfall.availBytes)} ` +
    'libres. cabe si cierras otras apps: abre recientes y ciérralas, porque ' +
    'LocalMind no puede hacerlo. si cargas igual, el sistema cerrará algunas ' +
    'por su cuenta y puede ir lento o fallar.' +
    (litert ? ' en CPU es más lento, pero falla menos que en GPU.' : '')
  );
}
