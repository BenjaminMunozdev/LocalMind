/**
 * Cuándo un arrastre abre o cierra el historial lateral.
 *
 * Desde cualquier parte, no solo desde el borde: con la navegación por
 * gestos de Android el borde izquierdo es «atrás» del sistema y la app no lo
 * recibe. Para no robarle el desplazamiento vertical a la conversación, el
 * arrastre tiene que ser claramente horizontal.
 */

/** Píxeles antes de decidir que es un arrastre de lado. */
export const SWIPE_SLOP = 12;
/** Cuánto más horizontal que vertical tiene que ser. */
const HORIZONTAL_RATIO = 1.5;
/** Velocidad (px/ms) que basta para abrir o cerrar aunque se suelte antes. */
const FLING = 0.3;

const horizontal = (dx: number, dy: number) => Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO;

/** Un arrastre hacia la derecha: abre. */
export function isOpenSwipe(dx: number, dy: number): boolean {
  return dx > SWIPE_SLOP && horizontal(dx, dy);
}

/** Un arrastre hacia la izquierda: cierra. */
export function isCloseSwipe(dx: number, dy: number): boolean {
  return dx < -SWIPE_SLOP && horizontal(dx, dy);
}

/**
 * Al soltar: queda abierto si se lanzó hacia la derecha, o si sin lanzarlo
 * quedó abierto más de la mitad.
 */
export function settlesOpen(openFraction: number, vx: number): boolean {
  if (vx > FLING) {
    return true;
  }
  if (vx < -FLING) {
    return false;
  }
  return openFraction > 0.5;
}
