/**
 * Proveedores en Ajustes y la pantalla de alta y edición.
 *
 * Lo que importa por encima de todo: la clave se escribe una vez y no se
 * vuelve a pintar nunca, y el estado de cada clave se dice sin mostrarla.
 *
 * @format
 */

import React from 'react';
import {NativeModules} from 'react-native';
import {Alert} from '../src/lib/dialog';
import ReactTestRenderer from 'react-test-renderer';

jest.mock('../src/lib/openai/client', () => {
  const actual = jest.requireActual('../src/lib/openai/client');
  return {...actual, listModels: jest.fn()};
});

import Provider from '../src/screens/Provider';
import Settings from '../src/screens/Settings';
import {DEFAULT_SETTINGS, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {listModels} from '../src/lib/openai/client';
import {ProviderError} from '../src/lib/openai/errors';
import {saveProvider, secretIdFor} from '../src/lib/providers';
import {loadProviders, resetAll, upsertProvider} from '../src/lib/storage';

const secrets = NativeModules.LocalMindSecretStore;
const KEY = 'sk-or-v1-0123456789abcdef';

function textOf(node: any): string {
  if (node == null) {
    return '';
  }
  if (typeof node === 'string') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join(' ');
  }
  return textOf(node.children);
}

/** Todo lo que hay en el árbol, texto y valores de las entradas incluidos. */
function everything(tree: ReactTestRenderer.ReactTestRenderer): string {
  const inputs = tree.root
    .findAll(n => typeof n.props.value === 'string')
    .map(n => n.props.value);
  // Los nodos hermanos se unen con espacio: se normaliza para comparar frases.
  return `${textOf(tree.toJSON())} ${inputs.join(' ')}`.replace(/\s+/g, ' ');
}

const byId = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
  tree.root.findByProps({testID: id});
const has = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
  tree.root.findAllByProps({testID: id}).length > 0;

async function press(tree: ReactTestRenderer.ReactTestRenderer, id: string) {
  await ReactTestRenderer.act(async () => {
    await byId(tree, id).props.onPress();
  });
}

async function type(tree: ReactTestRenderer.ReactTestRenderer, id: string, text: string) {
  await ReactTestRenderer.act(async () => {
    byId(tree, id).props.onChangeText(text);
  });
}

async function mountProvider(providerId: string | null, onClose = jest.fn()) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Provider providerId={providerId} onClose={onClose} />);
  });
  return {tree, onClose};
}

function makeLlm(): UseLlamaModel {
  return {
    settings: DEFAULT_SETTINGS,
    updateSettings: jest.fn(),
    modelName: null,
    lowMemory: false,
    usingJinja: true,
  } as unknown as UseLlamaModel;
}

async function mountSettings(onOpenProvider = jest.fn()) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <Settings llm={makeLlm()} onClose={() => {}} onOpenProvider={onOpenProvider} />,
    );
  });
  return {tree, onOpenProvider};
}

beforeEach(() => {
  resetAll();
  secrets.__reset();
  jest.clearAllMocks();
});

/* ─── Ajustes ─── */

describe('ajustes · proveedores', () => {
  it('sin ninguno, lo dice y deja añadir', async () => {
    const {tree, onOpenProvider} = await mountSettings();
    expect(textOf(tree.toJSON())).toContain('PROVEEDORES');
    expect(textOf(tree.toJSON())).toContain('ninguno todavía');
    await press(tree, 'add-provider');
    expect(onOpenProvider).toHaveBeenCalledWith(null);
  });

  it('cada fila dice host y estado de la clave, sin la clave', async () => {
    const withKey = await saveProvider({
      name: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      key: {kind: 'set', value: KEY},
    });
    await saveProvider({
      name: 'ollama',
      baseUrl: 'https://pc.tail1234.ts.net/v1',
      key: {kind: 'none'},
    });
    // Llegado de otro dispositivo: la lista viajó, la clave no.
    upsertProvider({
      id: 'lost',
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      hasKey: true,
      createdAt: Date.now() + 10,
    });

    const {tree, onOpenProvider} = await mountSettings();
    const all = everything(tree);
    expect(all).toContain('openrouter.ai · clave guardada');
    expect(all).toContain('pc.tail1234.ts.net · sin clave');
    expect(all).toContain('api.groq.com · clave perdida · vuelve a introducirla');
    expect(all).not.toContain(KEY);
    // El estado sale de check, que no trae el valor a JS.
    expect(secrets.get).not.toHaveBeenCalled();

    await press(tree, `provider-${withKey.id}`);
    expect(onOpenProvider).toHaveBeenCalledWith(withKey.id);
  });
});

/* ─── Alta ─── */

describe('proveedor nuevo', () => {
  it('un atajo rellena nombre y URL, y se guarda con su clave cifrada', async () => {
    const {tree, onClose} = await mountProvider(null);
    await press(tree, 'preset-openrouter');
    expect(byId(tree, 'provider-name').props.value).toBe('openrouter');
    expect(byId(tree, 'provider-url').props.value).toBe('https://openrouter.ai/api/v1');

    const keyInput = byId(tree, 'provider-key');
    expect(keyInput.props.secureTextEntry).toBe(true);
    await type(tree, 'provider-key', KEY);
    await press(tree, 'provider-save');

    expect(onClose).toHaveBeenCalled();
    const [saved] = loadProviders();
    expect(saved).toMatchObject({name: 'openrouter', hasKey: true});
    expect(secrets.set).toHaveBeenCalledWith(secretIdFor(saved.id), KEY);
  });

  it('el atajo de ollama marca que no lleva clave y dice qué completar', async () => {
    const {tree} = await mountProvider(null);
    await press(tree, 'preset-ollama');
    expect(has(tree, 'provider-key')).toBe(false);
    expect(textOf(tree.toJSON())).toContain('ts.net/v1');
    // Sin completar la URL no se guarda, y el error lo dice bien.
    await press(tree, 'provider-save');
    expect(textOf(tree.toJSON())).toContain('la URL base no es válida');
    expect(loadProviders()).toEqual([]);
  });

  it('los errores salen junto a su campo y no se guarda nada', async () => {
    const {tree, onClose} = await mountProvider(null);
    await type(tree, 'provider-url', 'http://192.168.1.10:11434/v1');
    await press(tree, 'provider-save');
    expect(textOf(tree.toJSON())).toContain('ponle un nombre');

    await type(tree, 'provider-name', 'casa');
    await press(tree, 'provider-save');
    expect(textOf(tree.toJSON())).toContain('tiene que empezar por https://');

    await type(tree, 'provider-url', 'https://casa.example/v1');
    await press(tree, 'provider-save');
    expect(textOf(tree.toJSON())).toContain('pega la clave');

    expect(onClose).not.toHaveBeenCalled();
    expect(loadProviders()).toEqual([]);
  });

  it('si el Keystore falla se dice y no se cierra', async () => {
    secrets.set.mockRejectedValueOnce(new Error(`boom ${KEY}`));
    const {tree, onClose} = await mountProvider(null);
    await press(tree, 'preset-groq');
    await type(tree, 'provider-key', KEY);
    await press(tree, 'provider-save');
    expect(textOf(byId(tree, 'provider-error'))).toBe('no se pudo guardar la clave cifrada');
    expect(onClose).not.toHaveBeenCalled();
    expect(loadProviders()).toEqual([]);
  });

  it('probar dice cuántos modelos responde, o por qué no', async () => {
    (listModels as jest.Mock).mockResolvedValueOnce([{id: 'a'}, {id: 'b'}, {id: 'c'}]);
    const {tree} = await mountProvider(null);
    await press(tree, 'preset-openrouter');
    await type(tree, 'provider-key', KEY);
    await press(tree, 'provider-probe');
    expect(textOf(byId(tree, 'provider-probe-result'))).toBe('responde · 3 modelos');
    expect(listModels).toHaveBeenCalledWith(
      {name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: KEY},
      {},
    );
    // Probar no guarda.
    expect(loadProviders()).toEqual([]);

    (listModels as jest.Mock).mockRejectedValueOnce(
      new ProviderError('auth', 'openrouter rechazó la clave (401)'),
    );
    await press(tree, 'provider-probe');
    expect(textOf(byId(tree, 'provider-probe-result'))).toBe('openrouter rechazó la clave (401)');
  });
});

/* ─── Edición ─── */

describe('proveedor existente', () => {
  async function existing() {
    return saveProvider({
      name: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      key: {kind: 'set', value: KEY},
    });
  }

  it('la clave guardada no se pinta: solo se puede reemplazar', async () => {
    const p = await existing();
    const {tree} = await mountProvider(p.id);
    expect(has(tree, 'provider-key')).toBe(false);
    expect(textOf(tree.toJSON())).toContain('guardada · no se vuelve a mostrar');
    expect(everything(tree)).not.toContain(KEY);
    expect(secrets.get).not.toHaveBeenCalled();

    await press(tree, 'provider-replace-key');
    expect(byId(tree, 'provider-key').props.value).toBe('');
  });

  it('guardar sin tocar la clave la conserva', async () => {
    const p = await existing();
    secrets.set.mockClear();
    const {tree, onClose} = await mountProvider(p.id);
    await type(tree, 'provider-name', 'or');
    await press(tree, 'provider-save');
    expect(onClose).toHaveBeenCalled();
    expect(loadProviders()[0]).toMatchObject({id: p.id, name: 'or', hasKey: true});
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it('una clave perdida pide volver a introducirla', async () => {
    upsertProvider({
      id: 'lost',
      name: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      hasKey: true,
      createdAt: 1,
    });
    const {tree} = await mountProvider('lost');
    expect(has(tree, 'provider-key')).toBe(true);
    expect(textOf(tree.toJSON())).toContain('clave perdida · vuelve a introducirla');
    await press(tree, 'provider-save');
    expect(textOf(tree.toJSON())).toContain('pega la clave');
  });

  it('pasar a sin clave la borra del almacén cifrado', async () => {
    const p = await existing();
    const {tree} = await mountProvider(p.id);
    await press(tree, 'provider-needs-key');
    await press(tree, 'provider-save');
    expect(secrets.remove).toHaveBeenCalledWith(secretIdFor(p.id));
    expect(loadProviders()[0].hasKey).toBe(false);
  });

  it('borrar pregunta antes y se lleva la clave', async () => {
    const p = await existing();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const {tree, onClose} = await mountProvider(p.id);
    await press(tree, 'provider-delete');

    expect(alert).toHaveBeenCalled();
    expect(loadProviders()).toHaveLength(1);
    const buttons = alert.mock.calls[0][2]!;
    const confirm = buttons.find(b => b.style === 'destructive')!;
    await ReactTestRenderer.act(async () => {
      await confirm.onPress!();
    });
    expect(loadProviders()).toEqual([]);
    expect(secrets.remove).toHaveBeenCalledWith(secretIdFor(p.id));
    expect(onClose).toHaveBeenCalled();
    alert.mockRestore();
  });
});
