/**
 * lifecycle/boot
 *
 * Qué hacer con el último modelo al abrir la app. Casi siempre es
 * recargarlo, pero no si el archivo ya no está, si cerró la app al cargarse,
 * si Android mató la app por memoria o si es un .litertlm grande sin CPU ni
 * GPU elegidas. Aquí se decide; aplicarlo a la pantalla es cosa del hook.
 */

import DeviceInfo from 'react-native-device-info';
import {isLiteRtModel, liteRtGpuStrain, type GpuStrain} from '../engines/litert';
import {fs} from '../models';
import {
  clearActiveModel,
  clearModelRef,
  loadActiveModel,
  loadBackendChoice,
  loadPendingLoad,
  type ActiveModel,
  type Settings,
} from '../storage';
import {isMemoryDeath, type LastExit} from './exitReason';

/**
 * Por debajo de esto el equipo es de poca RAM: ventana automática más chica y
 * menos turnos en la ventana deslizante.
 *
 * Era 8 GiB, y un teléfono que se vende como de 8 GB no llega: el kernel se
 * queda con una parte y el POCO F6 informa 7,12 GiB. Todos los de 8 GB caían
 * del lado de poca RAM (4096 en llama.rn, 2048 en LiteRT, dos turnos de
 * historial). Con 6 GiB, uno de 8 GB cuenta como normal y uno de 6 GB, que
 * informa unos 5,5, sigue siendo de poca RAM.
 */
export const RAM_THRESHOLD = 6 * 1024 * 1024 * 1024;

/** Si el equipo tiene poca RAM. null si no se pudo leer. */
export async function detectLowMemory(): Promise<boolean | null> {
  try {
    const totalRam = await DeviceInfo.getTotalMemory();
    return totalRam < RAM_THRESHOLD;
  } catch {
    // Detection failed — keep pessimistic default.
    return null;
  }
}

type Named = {name: string; path: string};

export type BootPlan =
  /** Nada que levantar: ningún modelo, un remoto o un arranque cancelado. */
  | {kind: 'none'}
  /** El archivo desapareció: se arranca limpio. */
  | {kind: 'missing'}
  /** Cerró la app al cargarse, también en modo reducido. */
  | ({kind: 'crashed'} & Named)
  /** Android mató la app por memoria: recarga el usuario. */
  | ({kind: 'memoryExit'; sizeBytes: number} & Named)
  /** Un .litertlm que en GPU dejaría al teléfono sin reserva: elige el usuario. */
  | ({kind: 'gpuChoice'; sizeBytes: number} & Named & GpuStrain)
  | ({kind: 'load'} & Named);

async function sizeOf(path: string): Promise<number> {
  try {
    return Number((await fs.stat(path)).size) || 0;
  } catch {
    // Sin tamaño, el aviso previo a cargar no puede medir: carga igual.
    return 0;
  }
}

/**
 * Decide qué hacer con `saved`, el modelo activo al cerrar. Suelta las
 * referencias que ya no sirven (un remoto sin proveedor, un archivo
 * borrado). `cancelled` corta a mitad si el hook se desmontó.
 */
export async function planBoot(
  saved: ActiveModel | null,
  options: {
    contextTokens: Settings['contextTokens'];
    lowMemory: boolean;
    /** Por qué murió el proceso anterior (readLastExit), leído una vez. */
    exit: LastExit | null;
  },
  cancelled: () => boolean,
): Promise<BootPlan> {
  if (!saved) {
    // Un remoto de un proveedor borrado no llegó a contar: se suelta.
    if (loadActiveModel()?.kind === 'remote') {
      clearActiveModel();
    }
    return {kind: 'none'};
  }
  // Con un remoto no hay nada que levantar: ni llama.rn ni servicio.
  if (saved.kind === 'remote' || cancelled()) {
    return {kind: 'none'};
  }
  const {name, path} = saved;

  // La ruta persistida puede haber muerto: modelo borrado, app reinstalada,
  // almacenamiento liberado. Arranque limpio, sin crash.
  let exists = false;
  try {
    exists = await fs.exists(path);
  } catch {
    exists = false;
  }
  if (!exists) {
    clearModelRef();
    return {kind: 'missing'};
  }

  // Si ya falló también en modo reducido, no se reintenta solo: cada
  // arranque volvería a cerrar la app. Queda en manos del usuario.
  const pending = loadPendingLoad();
  if (pending && pending.path === path && pending.crashes >= 1) {
    return {kind: 'crashed', name, path};
  }

  // Si Android cerró la app por memoria mientras trabajaba, recargar solo
  // volvería a ahogar el teléfono con las mismas apps abiertas (el
  // 2026-12-09 lo mató dos veces seguidas y trabó la interfaz del
  // sistema). Se avisa y recarga el usuario, después de cerrar apps.
  const {exit} = options;
  if (isMemoryDeath(exit)) {
    console.info(
      `[memoria] el proceso anterior murió por memoria (motivo ${exit!.reason}, ` +
        `señal ${exit!.status}, importancia ${exit!.importance}): no se recarga solo`,
    );
    return {kind: 'memoryExit', name, path, sizeBytes: await sizeOf(path)};
  }

  // Un .litertlm grande en GPU dejó al teléfono sin reserva (el
  // 2026-12-10, E4B al abrir la app, sin pasar por el aviso del selector).
  // Si el usuario aún no eligió CPU o GPU para él, elige antes de cargar.
  if (isLiteRtModel(path) && loadBackendChoice(path) === null) {
    const sizeBytes = await sizeOf(path);
    const strain = await liteRtGpuStrain(
      sizeBytes,
      path,
      options.contextTokens,
      options.lowMemory,
    );
    if (strain) {
      return {kind: 'gpuChoice', name, path, sizeBytes, ...strain};
    }
  }

  return {kind: 'load', name, path};
}
