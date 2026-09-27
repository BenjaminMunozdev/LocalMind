/**
 * Envoltorio del almacén de secretos.
 *
 * El cifrado vive en nativo y aquí no se puede probar; lo que se prueba es el
 * contrato que ve el resto de la app: leer nunca lanza, guardar y borrar sí
 * avisan, y ningún mensaje de error arrastra el valor.
 *
 * @format
 */

import {NativeModules} from 'react-native';
import {
  checkSecret,
  deleteSecret,
  readSecret,
  saveSecret,
  SecretStoreError,
} from '../src/lib/secrets';

const store = NativeModules.LocalMindSecretStore;
const KEY = 'sk-or-v1-0123456789abcdef';

beforeEach(() => {
  store.__reset();
  jest.clearAllMocks();
});

describe('secretos', () => {
  it('guarda, lee y borra', async () => {
    await saveSecret('provider.p1', KEY);
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'ok', value: KEY});
    await expect(checkSecret('provider.p1')).resolves.toBe('ok');
    await deleteSecret('provider.p1');
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'absent'});
    await expect(checkSecret('provider.p1')).resolves.toBe('absent');
  });

  it('comprobar el estado no trae el valor', async () => {
    await saveSecret('provider.p1', KEY);
    await checkSecret('provider.p1');
    expect(store.check).toHaveBeenCalledWith('provider.p1');
    expect(store.get).not.toHaveBeenCalled();
  });

  it('una entrada que ya no se abre se dice como tal, no como ausente', async () => {
    await saveSecret('provider.p1', KEY);
    store.__makeUnreadable('provider.p1');
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'unreadable'});
    await expect(checkSecret('provider.p1')).resolves.toBe('unreadable');
    // Volver a introducirla lo arregla.
    await saveSecret('provider.p1', KEY);
    await expect(checkSecret('provider.p1')).resolves.toBe('ok');
  });

  it('leer nunca lanza, aunque el nativo falle o responda basura', async () => {
    store.get.mockRejectedValueOnce(new Error(`boom ${KEY}`));
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'unreadable'});

    store.get.mockResolvedValueOnce({state: 'ok'});
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'unreadable'});

    store.get.mockResolvedValueOnce({state: 'raro'});
    await expect(readSecret('provider.p1')).resolves.toEqual({state: 'unreadable'});

    store.check.mockRejectedValueOnce(new Error('boom'));
    await expect(checkSecret('provider.p1')).resolves.toBe('unreadable');
  });

  it('guardar avisa si falla, sin repetir el mensaje nativo', async () => {
    store.set.mockRejectedValueOnce(new Error(`Keystore exploded with ${KEY}`));
    const err = await saveSecret('provider.p1', KEY).catch(e => e);
    expect(err).toBeInstanceOf(SecretStoreError);
    expect(err.message).toBe('no se pudo guardar la clave cifrada');
    expect(err.message).not.toContain(KEY);
  });

  it('borrar avisa si falla', async () => {
    store.remove.mockRejectedValueOnce(new Error('boom'));
    await expect(deleteSecret('provider.p1')).rejects.toThrow('no se pudo borrar la clave');
  });

  it('un id con caracteres fuera del patrón no llega al nativo', async () => {
    await expect(saveSecret('../prefs', KEY)).rejects.toBeInstanceOf(SecretStoreError);
    await expect(deleteSecret('')).rejects.toBeInstanceOf(SecretStoreError);
    await expect(readSecret('a b')).resolves.toEqual({state: 'absent'});
    await expect(checkSecret('a/b')).resolves.toBe('absent');
    expect(store.set).not.toHaveBeenCalled();
    expect(store.get).not.toHaveBeenCalled();
  });
});

describe('sin módulo nativo', () => {
  let secrets: typeof import('../src/lib/secrets');
  const saved = NativeModules.LocalMindSecretStore;

  beforeAll(() => {
    delete NativeModules.LocalMindSecretStore;
    jest.isolateModules(() => {
      secrets = require('../src/lib/secrets');
    });
  });
  afterAll(() => {
    NativeModules.LocalMindSecretStore = saved;
  });

  it('leer dice que no hay almacén, y guardar lo dice como error', async () => {
    await expect(secrets.readSecret('provider.p1')).resolves.toEqual({
      state: 'unavailable',
    });
    await expect(secrets.checkSecret('provider.p1')).resolves.toBe('unavailable');
    await expect(secrets.saveSecret('provider.p1', KEY)).rejects.toThrow(
      'este dispositivo no tiene almacén cifrado para claves',
    );
    // Borrar sin almacén no tiene nada que borrar.
    await expect(secrets.deleteSecret('provider.p1')).resolves.toBeUndefined();
  });
});
