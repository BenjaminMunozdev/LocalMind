/**
 * dialog
 *
 * Los avisos y preguntas de la app, con la misma forma que el `Alert` de React
 * Native, que muestra el diálogo genérico de Android. Los dibuja
 * `components/Dialog`, montado una vez en App.
 */

export interface DialogButton {
  text: string;
  style?: 'cancel' | 'destructive';
  onPress?: () => void;
}

export interface DialogRequest {
  title: string;
  message?: string;
  /** Sin botones, el diálogo pone uno para cerrar. */
  buttons: DialogButton[];
  /** Se puede cerrar sin elegir, aunque no haya un botón de cancelar. */
  cancelable: boolean;
}

/** Uno a la vez: el que llega con otro abierto espera su turno. */
let queue: readonly DialogRequest[] = [];
const listeners = new Set<() => void>();

function set(next: readonly DialogRequest[]): void {
  queue = next;
  listeners.forEach(l => l());
}

export const Alert = {
  alert(
    title: string,
    message?: string,
    buttons: DialogButton[] = [],
    options?: {cancelable?: boolean},
  ): void {
    const cancelable =
      options?.cancelable === true || buttons.length === 0 || buttons.some(b => b.style === 'cancel');
    set([...queue, {title, message, buttons, cancelable}]);
  },
};

export const currentDialog = (): DialogRequest | null => queue[0] ?? null;

export function subscribeDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Cierra el que se ve y avisa al botón elegido, si hubo uno. */
export function closeDialog(button?: DialogButton): void {
  set(queue.slice(1));
  button?.onPress?.();
}
