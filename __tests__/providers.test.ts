/**
 * Proveedores: lo que coordina almacén, claves cifradas y cliente.
 *
 * Lo delicado es el orden de las escrituras: nunca debe quedar un proveedor
 * que dice llevar una clave que no existe, ni una clave huérfana que el
 * usuario cree borrada.
 *
 * @format
 */

import {NativeModules} from 'react-native';
import {
  deleteProvider,
  DraftError,
  hostOf,
  keyStateOf,
  probeProvider,
  resolveProviderConfig,
  saveProvider,
  secretIdFor,
  validateDraft,
} from '../src/lib/providers';
import {ProviderError} from '../src/lib/openai/errors';
import {SecretStoreError} from '../src/lib/secrets';
import type {Transport} from '../src/lib/openai/transport';
import {
  loadCatalog,
  loadFavorites,
  loadProvider,
  loadProviders,
  MAX_PROVIDERS,
  resetAll,
  saveCatalog,
  setFavorite,
  upsertProvider,
} from '../src/lib/storage';

const secrets = NativeModules.LocalMindSecretStore;
const KEY = 'sk-or-v1-0123456789abcdef';
const URL = 'https://openrouter.ai/api/v1';

beforeEach(() => {
  resetAll();
  secrets.__reset();
  jest.clearAllMocks();
});

const newDraft = (over: Record<string, unknown> = {}) => ({
  name: 'openrouter',
  baseUrl: URL,
  key: {kind: 'set' as const, value: KEY},
  ...over,
});

describe('validación', () => {
  it.each([
    [{name: '  '}, 'name', 'ponle un nombre'],
    [{name: 'x'.repeat(40)}, 'name', 'como mucho 32 caracteres'],
    [{baseUrl: 'http://192.168.1.10:11434/v1'}, 'baseUrl', 'https://'],
    [{baseUrl: 'https://'}, 'baseUrl', 'no es válida'],
    [{key: {kind: 'set', value: '   '}}, 'key', 'pega la clave'],
    [{key: {kind: 'keep'}}, 'key', 'pega la clave'],
  ])('%j → %s', (over, field, message) => {
    let err: DraftError | undefined;
    try {
      validateDraft(newDraft(over) as any, []);
    } catch (e) {
      err = e as DraftError;
    }
    expect(err).toBeInstanceOf(DraftError);
    expect(err!.field).toBe(field);
    expect(err!.message).toContain(message);
  });

  it('el nombre no se repite, sin distinguir mayúsculas', () => {
    const others = [
      {id: 'a', name: 'OpenRouter', baseUrl: URL, hasKey: true, createdAt: 1},
    ];
    expect(() => validateDraft(newDraft(), others)).toThrow('ya hay un proveedor');
    // El propio proveedor sí puede conservar su nombre.
    expect(validateDraft(newDraft({id: 'a'}), others).name).toBe('openrouter');
  });

  it('normaliza nombre y URL', () => {
    expect(validateDraft(newDraft({name: '  groq ', baseUrl: ' https://api.groq.com/openai/v1/ '}), [])).toEqual({
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
    });
  });

  it('no deja pasar del tope', () => {
    const others = Array.from({length: MAX_PROVIDERS}, (_, i) => ({
      id: `p${i}`,
      name: `p${i}`,
      baseUrl: URL,
      hasKey: false,
      createdAt: i,
    }));
    expect(() => validateDraft(newDraft(), others)).toThrow(/como mucho 16/);
  });
});

describe('guardar', () => {
  it('uno nuevo con clave: la clave va cifrada y en MMKV solo queda que la lleva', async () => {
    const p = await saveProvider(newDraft());
    expect(p).toMatchObject({name: 'openrouter', baseUrl: URL, hasKey: true});
    expect(secrets.set).toHaveBeenCalledWith(secretIdFor(p.id), KEY);
    expect(loadProvider(p.id)).toEqual(p);
    expect(JSON.stringify(loadProviders())).not.toContain(KEY);
    await expect(keyStateOf(p)).resolves.toBe('ok');
  });

  it('recorta espacios alrededor de la clave pegada', async () => {
    const p = await saveProvider(newDraft({key: {kind: 'set', value: `  ${KEY}\n`}}));
    expect(secrets.set).toHaveBeenCalledWith(secretIdFor(p.id), KEY);
  });

  it('uno sin clave, como un ollama propio, no toca el almacén cifrado', async () => {
    const p = await saveProvider(
      newDraft({name: 'ollama', baseUrl: 'https://pc.tail1234.ts.net/v1', key: {kind: 'none'}}),
    );
    expect(p.hasKey).toBe(false);
    expect(secrets.set).not.toHaveBeenCalled();
    await expect(keyStateOf(p)).resolves.toBe('none');
  });

  it('si el Keystore falla no queda un proveedor que dice llevar clave', async () => {
    secrets.set.mockRejectedValueOnce(new Error('keystore'));
    await expect(saveProvider(newDraft())).rejects.toBeInstanceOf(SecretStoreError);
    expect(loadProviders()).toEqual([]);
  });

  it('al editar sin tocar la clave, se conserva', async () => {
    const p = await saveProvider(newDraft());
    secrets.set.mockClear();
    const edited = await saveProvider({id: p.id, name: 'or', baseUrl: URL, key: {kind: 'keep'}});
    expect(edited).toMatchObject({id: p.id, name: 'or', hasKey: true, createdAt: p.createdAt});
    expect(secrets.set).not.toHaveBeenCalled();
    await expect(resolveProviderConfig(p.id)).resolves.toMatchObject({apiKey: KEY});
  });

  it('reemplazar la clave la sustituye', async () => {
    const p = await saveProvider(newDraft());
    await saveProvider({id: p.id, name: 'openrouter', baseUrl: URL, key: {kind: 'set', value: 'sk-nueva-000000'}});
    await expect(resolveProviderConfig(p.id)).resolves.toMatchObject({apiKey: 'sk-nueva-000000'});
  });

  it('marcar que ya no lleva clave la borra del almacén cifrado', async () => {
    const p = await saveProvider(newDraft());
    const edited = await saveProvider({id: p.id, name: 'openrouter', baseUrl: URL, key: {kind: 'none'}});
    expect(edited.hasKey).toBe(false);
    expect(secrets.remove).toHaveBeenCalledWith(secretIdFor(p.id));
    await expect(keyStateOf({...edited, hasKey: true})).resolves.toBe('lost');
  });

  it('cambiar la URL olvida la lista de modelos pero no los favoritos', async () => {
    const p = await saveProvider(newDraft());
    saveCatalog(p.id, [{id: 'm'}]);
    setFavorite(p.id, 'm', true);

    await saveProvider({id: p.id, name: 'openrouter', baseUrl: URL, key: {kind: 'keep'}});
    expect(loadCatalog(p.id)).not.toBeNull();

    await saveProvider({id: p.id, name: 'openrouter', baseUrl: 'https://otra.example/v1', key: {kind: 'keep'}});
    expect(loadCatalog(p.id)).toBeNull();
    expect(loadFavorites()).toEqual([{providerId: p.id, modelId: 'm'}]);
  });
});

describe('borrar', () => {
  it('se lleva la clave y lo que cuelga del proveedor', async () => {
    const p = await saveProvider(newDraft());
    setFavorite(p.id, 'm', true);
    await deleteProvider(p.id);
    expect(secrets.remove).toHaveBeenCalledWith(secretIdFor(p.id));
    expect(loadProviders()).toEqual([]);
    expect(loadFavorites()).toEqual([]);
  });

  it('si la clave no se puede borrar, el proveedor se queda', async () => {
    const p = await saveProvider(newDraft());
    secrets.remove.mockRejectedValueOnce(new Error('keystore'));
    await expect(deleteProvider(p.id)).rejects.toBeInstanceOf(SecretStoreError);
    expect(loadProvider(p.id)).not.toBeNull();
  });
});

describe('usar', () => {
  it('resuelve la configuración con la clave descifrada', async () => {
    const p = await saveProvider(newDraft());
    await expect(resolveProviderConfig(p.id)).resolves.toEqual({
      name: 'openrouter',
      baseUrl: URL,
      apiKey: KEY,
    });
  });

  it('una clave perdida al pasar a otro dispositivo se dice como tal', async () => {
    // Así llega tras una transferencia: la lista viaja, la clave no.
    upsertProvider({id: 'p9', name: 'groq', baseUrl: URL, hasKey: true, createdAt: 1});
    const p = loadProvider('p9')!;
    await expect(keyStateOf(p)).resolves.toBe('lost');
    await expect(resolveProviderConfig('p9')).rejects.toMatchObject({
      kind: 'config',
      message: 'groq: clave perdida · vuelve a introducirla en ajustes',
    });
  });

  it('una clave ilegible se dice como tal', async () => {
    const p = await saveProvider(newDraft());
    secrets.__makeUnreadable(secretIdFor(p.id));
    await expect(keyStateOf(p)).resolves.toBe('unreadable');
    await expect(resolveProviderConfig(p.id)).rejects.toThrow('clave ilegible');
  });

  it('un proveedor que ya no existe no se puede usar', async () => {
    await expect(resolveProviderConfig('nada')).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('probar', () => {
  function answering(body: string) {
    const requests: Array<{url: string; headers: Record<string, string>}> = [];
    const transport: Transport = (request, handlers) => {
      requests.push({url: request.url, headers: request.headers});
      handlers.onHead(200, () => null);
      handlers.onText(body);
      return {done: Promise.resolve('complete'), abort: () => {}};
    };
    return {transport, requests};
  }

  it('prueba lo que hay en el formulario sin guardar nada', async () => {
    const {transport, requests} = answering('{"data":[{"id":"a"},{"id":"b"}]}');
    const models = await probeProvider(newDraft(), {transport});
    expect(models).toHaveLength(2);
    expect(requests[0]).toEqual({
      url: `${URL}/models`,
      headers: {Accept: 'application/json', Authorization: `Bearer ${KEY}`},
    });
    expect(loadProviders()).toEqual([]);
  });

  it('con la clave sin tocar de uno existente, usa la guardada', async () => {
    const p = await saveProvider(newDraft());
    const {transport, requests} = answering('{"data":[]}');
    await probeProvider({id: p.id, name: 'openrouter', baseUrl: URL, key: {kind: 'keep'}}, {transport});
    expect(requests[0].headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it('sin clave no manda Authorization', async () => {
    const {transport, requests} = answering('{"data":[]}');
    await probeProvider(newDraft({key: {kind: 'none'}}), {transport});
    expect('Authorization' in requests[0].headers).toBe(false);
  });

  it('un formulario que no vale no llega a la red', async () => {
    const {transport, requests} = answering('{}');
    await expect(
      probeProvider(newDraft({baseUrl: 'http://x'}), {transport}),
    ).rejects.toBeInstanceOf(DraftError);
    expect(requests).toHaveLength(0);
  });
});

it('displayModelId quita solo el prefijo models/', () => {
  const {displayModelId} = require('../src/lib/providers');
  expect(displayModelId('models/gemini-3.8-flash')).toBe('gemini-3.8-flash');
  expect(displayModelId('anthropic/claude-sonnet-4.5')).toBe('anthropic/claude-sonnet-4.5');
  // Solo como prefijo: un id que lo contiene más adentro se deja.
  expect(displayModelId('acme/models/x')).toBe('acme/models/x');
});

it('hostOf saca el host de la URL base', () => {
  expect(hostOf('https://openrouter.ai/api/v1')).toBe('openrouter.ai');
  expect(hostOf('https://pc.tail1234.ts.net/v1')).toBe('pc.tail1234.ts.net');
});

describe('cadena de respaldo', () => {
  const {loadFallbacks, setFallback, MAX_FALLBACKS} = require('../src/lib/storage');

  it('guarda en orden, sin repetidos y hasta el tope', () => {
    setFallback('a', 'm1', true);
    setFallback('b', 'm2', true);
    setFallback('a', 'm1', true);
    for (let i = 0; i < MAX_FALLBACKS + 2; i++) {
      setFallback('c', `x${i}`, true);
    }
    const chain = loadFallbacks();
    expect(chain).toHaveLength(MAX_FALLBACKS);
    expect(chain.slice(0, 2)).toEqual([
      {providerId: 'b', modelId: 'm2'},
      {providerId: 'a', modelId: 'm1'},
    ]);
    setFallback('b', 'm2', false);
    expect(loadFallbacks()[0]).toEqual({providerId: 'a', modelId: 'm1'});
  });

  it('borrar un proveedor lo saca de la cadena', async () => {
    const p = await saveProvider(newDraft());
    setFallback(p.id, 'llama', true);
    setFallback('otro', 'm', true);
    await deleteProvider(p.id);
    expect(loadFallbacks()).toEqual([{providerId: 'otro', modelId: 'm'}]);
  });
});
