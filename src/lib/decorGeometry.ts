/**
 * Geometría de las decoraciones: de fracciones del área de mensajes a
 * píxeles, qué hay bajo un dedo, y mover o pellizcar sin salirse.
 */

import {clampSize, clampSpot, type Decoration} from './storage';

export interface Area {
  w: number;
  h: number;
}

type Placed = Pick<Decoration, 'id' | 'x' | 'y' | 'size'>;

/** La caja de una decoración: cuadrada, de lado `size` × ancho, centrada en (x, y). */
export function boxOf(d: Placed, area: Area) {
  const side = d.size * area.w;
  return {left: d.x * area.w - side / 2, top: d.y * area.h - side / 2, side};
}

/** La de más arriba bajo el punto (la última dibujada), o null. */
export function hitTest(list: readonly Placed[], area: Area, px: number, py: number): string | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const b = boxOf(list[i], area);
    if (px >= b.left && px <= b.left + b.side && py >= b.top && py <= b.top + b.side) {
      return list[i].id;
    }
  }
  return null;
}

/** Mueve el centro unos píxeles; el centro no sale del área. */
export function moveBy<T extends Placed>(d: T, dx: number, dy: number, area: Area): T {
  if (!area.w || !area.h) {
    return d;
  }
  return {...d, x: clampSpot(d.x + dx / area.w, d.x), y: clampSpot(d.y + dy / area.h, d.y)};
}

/** El tamaño al pellizcar: el de partida por cuánto se abrieron los dedos. */
export function pinchSize(startSize: number, startDistance: number, distance: number): number {
  return startDistance > 0 ? clampSize(startSize * (distance / startDistance)) : startSize;
}
