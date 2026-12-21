/**
 * El shell: una pantalla a la vez, navegación propia con useState y el botón
 * atrás de Android. Sin librería de navegación, así que las rutas se prueban
 * aquí o no se prueban en ningún sitio.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {BackHandler, StyleSheet} from 'react-native';
import App from '../App';

/**
 * Lo que se ve: la conversación oculta sigue montada, pero no cuenta. Con el
 * historial lateral abierto, el chat queda detrás, fuera del lector de
 * pantalla; y el panel, mientras termina de cerrarse, tampoco cuenta.
 */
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
    if (
      StyleSheet.flatten(node.props?.style)?.display === 'none' ||
      node.props?.importantForAccessibility === 'no-hide-descendants'
    ) {
      return '';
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
  expect(inHistory).not.toContain('¿En qué te ayudo?');

  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-settings'}).props.onPress();
  });

  const inSettings = textOf(tree);
  expect(inSettings).toContain('temperatura');
  expect(inSettings).toContain('ventana de contexto');
  // Una pantalla a la vez: la conversación sigue montada, pero no se ve.
  // «EMPEZAR POR» es del estado vacío de conversación; el marcador de
  // posición del campo no vale, que es una prop y no texto renderizado.
  expect(inSettings).not.toContain('¿En qué te ayudo?');

  // Atrás desde ajustes vuelve al chat: la tuerca está en su cabecera.
  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });
  expect(textOf(tree)).toContain('¿En qué te ayudo?');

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

test('abrir otra conversación desde el historial la muestra al volver al chat', async () => {
  // Dos conversaciones guardadas; la abierta al arrancar es la segunda.
  const storage = {...require('../src/lib/storage'), ...require('../src/lib/chats')};
  storage.resetAll();
  storage.saveChatState(
    [{id: 'u-1', kind: 'user', text: 'la primera conversación'}],
    [{role: 'user', content: 'la primera conversación'}],
  );
  const firstId = storage.currentSessionId();
  storage.startNewSession();
  storage.saveChatState(
    [{id: 'u-1', kind: 'user', text: 'la segunda conversación'}],
    [{role: 'user', content: 'la segunda conversación'}],
  );

  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  expect(textOf(tree)).toContain('la segunda conversación');

  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-history'}).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: `session-${firstId}`}).props.onPress();
  });

  // De vuelta en el chat: la que se abrió, no la del arranque.
  const text = textOf(tree);
  expect(text).toContain('la primera conversación');
  expect(text).not.toContain('la segunda conversación');
  // Y la abierta no se ha llevado una copia de la otra al guardarse.
  const opened = storage.loadSession(firstId);
  expect(opened.blocks.map((b: any) => b.text)).toEqual(['la primera conversación']);

  await ReactTestRenderer.act(() => tree.unmount());
});

test('empezar una conversación nueva fuera del chat la deja en blanco al volver', async () => {
  const storage = {...require('../src/lib/storage'), ...require('../src/lib/chats')};
  const History = require('../src/screens/History').default;
  storage.resetAll();
  storage.saveChatState(
    [{id: 'u-1', kind: 'user', text: 'la de antes'}],
    [{role: 'user', content: 'la de antes'}],
  );
  const oldId = storage.currentSessionId();
  const spy = jest.spyOn(BackHandler, 'addEventListener');

  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-history'}).props.onPress();
  });
  // Lo que hacen el selector y el catálogo al elegir «empezar una nueva»:
  // la pide fuera del chat y luego vuelven a él.
  const llm = tree.root.findByType(History).props.llm;
  await ReactTestRenderer.act(async () => {
    llm.newConversation();
  });
  await ReactTestRenderer.act(async () => {
    expect(backHandler(spy)()).toBe(true);
  });

  expect(textOf(tree)).not.toContain('la de antes');
  expect(textOf(tree)).toContain('¿En qué te ayudo?');
  // La anterior sigue entera y la nueva no se llevó una copia.
  expect(storage.loadSession(oldId).blocks).toHaveLength(1);
  expect(storage.loadSession(storage.currentSessionId())).toBeNull();

  spy.mockRestore();
  await ReactTestRenderer.act(() => tree.unmount());
});
