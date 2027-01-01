/**
 * heat
 *
 * La temperatura del teléfono, a la vista junto a un modelo local, y desde
 * cuándo avisar que va a ir más lento. Es la de la batería: la única que Android da sin permisos, y la que
 * se anotó al medir. Con el q36 en un POCO F6: más de 5 tok/s a 36 °C, 3,5 a
 * 39, 2,7 entre 39 y 41, y unos 2 a 43.
 */

import {NativeModules} from 'react-native';

const HOT = 40;
/** Para dejar de avisar tiene que bajar de aquí: si no, parpadearía en el borde. */
const COOL = 39;

/** En °C, o null si no se pudo leer. Nunca lanza. */
export async function readTemperature(): Promise<number | null> {
  try {
    const celsius = await NativeModules.LocalMindMemory?.temperature?.();
    return typeof celsius === 'number' && celsius > 0 ? celsius : null;
  } catch {
    return null;
  }
}

export interface Heat {
  /** En °C, sin decimales y hacia abajo: 39,6 no se ve como 40 sin su aviso. */
  celsius: number;
  hot: boolean;
}

/** Lo que hay que mostrar tras una lectura. Devuelve `prev` si nada cambia, para no redibujar. */
export function nextHeat(prev: Heat | null, celsius: number | null): Heat | null {
  if (celsius === null) {
    return null;
  }
  const next = {celsius: Math.floor(celsius), hot: celsius >= (prev?.hot ? COOL : HOT)};
  return prev?.celsius === next.celsius && prev.hot === next.hot ? prev : next;
}
