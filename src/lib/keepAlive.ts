/**
 * keepAlive
 *
 * Puente hacia el módulo nativo que sostiene el proceso: un servicio en primer
 * plano mientras hay un modelo mapeado, y un wake lock parcial mientras el
 * modelo escribe.
 *
 * Como el resto de `lib`, nada de aquí lanza. Si el módulo nativo no está
 * —otra plataforma, un binario viejo— la app funciona igual, solo que
 * expuesta a que el sistema la mate al pasar a segundo plano.
 */

import {NativeModules, PermissionsAndroid, Platform} from 'react-native';

interface KeepAliveNative {
  start(text: string): void;
  update(text: string): void;
  stop(): void;
  stopWithNotice?(text: string): void;
  holdCpu(): void;
  releaseCpu(): void;
}

// La presencia del módulo es la única condición: fuera de Android no existe y
// todo esto se queda en nada, sin ramas por plataforma que mantener.
const native: KeepAliveNative | null =
  (NativeModules.LocalMindKeepAlive as KeepAliveNative | undefined) ?? null;

/** A partir de Android 13 la notificación necesita permiso; el servicio no. */
const NOTIFICATION_PERMISSION_SDK = 33;

let permissionAsked = false;

/**
 * Pide el permiso de notificaciones una sola vez. Si se deniega, el servicio
 * sigue corriendo y el proceso sigue protegido: lo único que se pierde es ver
 * la notificación.
 */
function askForNotifications(): void {
  if (permissionAsked || Platform.OS !== 'android') {
    return;
  }
  if ((Platform.Version as number) < NOTIFICATION_PERMISSION_SDK) {
    return;
  }
  permissionAsked = true;
  try {
    PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    ).catch(() => {});
  } catch {
    // Sin permiso no hay nada que hacer, y desde luego nada que romper.
  }
}

export function startKeepAlive(text: string): void {
  if (!native) {
    return;
  }
  askForNotifications();
  try {
    native.start(text);
  } catch {
    // El proceso queda desprotegido; el turno se sigue guardando a trozos.
  }
}

export function updateKeepAlive(text: string): void {
  try {
    native?.update(text);
  } catch {
    // El texto de una notificación no merece romper un turno.
  }
}

export function stopKeepAlive(): void {
  try {
    native?.stop();
  } catch {
    // Si no se pudo parar, el servicio muere con el proceso.
  }
}

/** Sostiene la CPU mientras dura el turno. Siempre emparejado con release. */
export function holdCpu(): void {
  try {
    native?.holdCpu();
  } catch {
    // Sin wake lock la generación se arrastra con la pantalla apagada.
  }
}

export function releaseCpu(): void {
  try {
    native?.releaseCpu();
  } catch {
    // El módulo nativo tiene su propio tope de tiempo por si acaso.
  }
}

/**
 * Para el servicio dejando un aviso en la notificación, para cuando la app
 * soltó el modelo por su cuenta y el usuario no está mirando.
 */
export function stopKeepAliveWithNotice(text: string): void {
  try {
    if (native?.stopWithNotice) {
      native.stopWithNotice(text);
    } else {
      native?.stop();
    }
  } catch {
    // Si no se pudo parar, el servicio muere con el proceso.
  }
}
