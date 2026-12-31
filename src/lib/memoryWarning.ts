/**
 * Texto del aviso de memoria, el mismo antes de cargar (selector) y después
 * (en el hilo), para que diga lo mismo en los dos sitios.
 */

import {tr} from './i18n';

const GiB = 1024 ** 3;

const gbLabel = (bytes: number) => `${(bytes / GiB).toFixed(1)} GB`;

export function memoryWarningText(shortfall: {
  needBytes: number;
  availBytes: number;
  fromStorage?: boolean;
}): string {
  if (shortfall.fromStorage) {
    return tr('carga.moe_lee_del_almacenamiento');
  }
  return (
    tr('carga.puede_no_caber_en_memoria', {necesita: gbLabel(shortfall.needBytes), libres: gbLabel(shortfall.availBytes)})
  );
}

/**
 * Un .litertlm grande en GPU: cabe, pero deja al teléfono sin reserva (ver
 * GPU_STRAIN_FRACTION). Si el archivo es «-gpu», no hay CPU que ofrecer.
 */
export function gpuStrainText(needBytes: number, gpuOnly: boolean): string {
  return (
    tr('carga.necesita_en_gpu_este_modelo', {necesita: gbLabel(needBytes), extra: (gpuOnly
      ? tr('carga.este_archivo_solo_corre_en')
      : tr('carga.en_cpu_va_mas_lento'))})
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
    tr('carga.necesita_y_hay_libres_cabe', {necesita: gbLabel(shortfall.needBytes), libres: gbLabel(shortfall.availBytes), extra: (litert ? tr('carga.en_cpu_es_mas_lento') : '')})
  );
}
