/**
 * El shell: una pantalla a la vez, navegación propia con useState y el botón
 * atrás de Android. Sin librería de navegación, así que las rutas se prueban
 * aquí o no se prueban en ningún sitio.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {BackHandler} from 'react-native';
import App from '../App';

function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  const walk = (node: any): string => {
    if (node == null) {
      return '';
    }
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(walk).join(' ');
    }
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

/** Último manejador registrado en el botón atrás. */
function backHandler(spy: jest.SpyInstance): () => boolean {
  const calls = spy.mock.calls;
  return calls[calls.length - 1][1] as () => boolean;
}

test('renders correctly', async () => {
  await ReactTestRenderer.act(() => {
    ReactTestRenderer.create(<App />);
  });
});

test('llega a ajustes por el historial y vuelve con el botón atrás', async () => {
  const spy = jest.spyOn(BackHandler, 'addEventListener');
  let tree!: ReactTestRenderer.ReactTestRenderer;

  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });

  // En conversación, el botón atrás no se come el evento: cierra la app.
  expect(backHandler(spy)()).toBe(false);

  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-history'}).props.onPress();
  });

  const inHistory = textOf(tree);
  expect(inHistory).toContain('historial');
  expect(inHistory).toContain('Ninguna conversación guardada');
  expect(inHistory).not.toContain('EMPEZAR POR');

  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-settings'}).props.onPress();
  });

  const inSettings = textOf(tree);
  expect(inSettings).toContain('temperatura');
  expect(inSettings).toContain('ventana de contexto');
  // Una pantalla a la vez: la conversación no sigue montada debajo.
  // «EMPEZAR POR» es del estado vacío de conversación; el marcador de
  // posición del campo no vale, que es una prop y no texto renderizado.
  expect(inSettings).not.toContain('EMPEZAR POR');

  // Atrás desde ajustes vuelve al historial, no al chat: es de donde vino.
  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });
  expect(textOf(tree)).toContain('Ninguna conversación guardada');

  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });
  expect(textOf(tree)).toContain('EMPEZAR POR');

  spy.mockRestore();
  await ReactTestRenderer.act(() => tree.unmount());
});

test('de ajustes a un proveedor nuevo, y atrás vuelve a ajustes', async () => {
  const spy = jest.spyOn(BackHandler, 'addEventListener');
  let tree!: ReactTestRenderer.ReactTestRenderer;

  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-history'}).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-settings'}).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'add-provider'}).props.onPress();
  });

  const inProvider = textOf(tree);
  expect(inProvider).toContain('nuevo proveedor');
  expect(inProvider).not.toContain('temperatura');

  // Atrás desde un proveedor vuelve a ajustes, de donde vino.
  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });
  expect(textOf(tree)).toContain('temperatura');

  spy.mockRestore();
  await ReactTestRenderer.act(() => tree.unmount());
});
