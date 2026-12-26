/**
 * secrets
 *
 * Puente hacia el almacén de secretos nativo: las claves de API, cifradas con
 * una clave del AndroidKeyStore que no sale del dispositivo. Nunca pasan por
 * MMKV, que guarda en claro.
 *
 * La clave solo entra en JS para firmar una petición: se lee justo antes, no
 * se guarda en estado de React ni en ningún almacén, y no aparece en errores.
 * Para enseñar si una clave está bien existe `checkSecret`, que descifra en
 * nativo y no devuelve el valor.
 *
 * Como el resto de `lib`, leer no lanza nunca. Guardar y borrar sí: son
 * acciones del usuario, y si fallan tiene que saberlo en vez de creer que su
 * clave está guardada.
 */

import {NativeModules} from 'react-native';
import {tr} from './i18n';

export type SecretState =
  /** Guardada y se descifra. */
  | 'ok'
  /** No hay nada guardado con ese id. */
  | 'absent'
  /**
   * Hay algo guardado que ya no se puede abrir: datos restaurados en otro
   * dispositivo, o una clave del Keystore invalidada por el sistema. Solo se
   * arregla volviendo a introducirla.
   */
  | 'unreadable'
  /** No hay almacén: otra plataforma o un binario sin el módulo. */
  | 'unavailable';

export type SecretRead =
  | {state: 'ok'; value: string}
  | {state: Exclude<SecretState, 'ok'>};

interface SecretStoreNative {
  set(id: string, value: string): Promise<void>;
  get(id: string): Promise<{state: string; value?: string}>;
  check(id: string): Promise<string>;
  remove(id: string): Promise<void>;
}

const native: SecretStoreNative | null =
  (NativeModules.LocalMindSecretStore as SecretStoreNative | undefined) ?? null;

/** El mismo patrón que valida el módulo nativo: es la clave del archivo. */
const ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export class SecretStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretStoreError';
  }
}

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new SecretStoreError('id de secreto no válido');
  }
}

function toState(value: unknown): Exclude<SecretState, 'unavailable'> {
  return value === 'ok' || value === 'absent' || value === 'unreadable'
    ? value
    : 'unreadable';
}

/**
 * Cifra y guarda. Lanza SecretStoreError si no se pudo: el usuario tiene que
 * saber que su clave NO quedó guardada.
 */
export async function saveSecret(id: string, value: string): Promise<void> {
  assertId(id);
  if (!native) {
    throw new SecretStoreError(tr('claves.este_dispositivo_no_tiene_almacen'));
  }
  try {
    await native.set(id, value);
  } catch {
    // El mensaje nativo no se reenvía: no hay nada en él que el usuario pueda
    // usar, y así ningún detalle de la petición acaba en pantalla.
    throw new SecretStoreError(tr('claves.no_se_pudo_guardar_la'));
  }
}

/** Lee y descifra. Nunca lanza. */
export async function readSecret(id: string): Promise<SecretRead> {
  if (!native || !ID_PATTERN.test(id)) {
    return {state: native ? 'absent' : 'unavailable'};
  }
  try {
    const result = await native.get(id);
    const state = toState(result?.state);
    if (state === 'ok') {
      return typeof result.value === 'string'
        ? {state: 'ok', value: result.value}
        : {state: 'unreadable'};
    }
    return {state};
  } catch {
    return {state: 'unreadable'};
  }
}

/** Estado de una clave sin traer su valor a JS. Nunca lanza. */
export async function checkSecret(id: string): Promise<SecretState> {
  if (!native) {
    return 'unavailable';
  }
  if (!ID_PATTERN.test(id)) {
    return 'absent';
  }
  try {
    return toState(await native.check(id));
  } catch {
    return 'unreadable';
  }
}

/** Borra. Lanza si no se pudo: una clave que el usuario cree borrada debe estarlo. */
export async function deleteSecret(id: string): Promise<void> {
  assertId(id);
  if (!native) {
    return; // Sin almacén no hay nada guardado.
  }
  try {
    await native.remove(id);
  } catch {
    throw new SecretStoreError(tr('comun.no_se_pudo_borrar_la'));
  }
}
