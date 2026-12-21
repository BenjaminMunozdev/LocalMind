/**
 * Ir a otra pantalla con una respuesta en curso no la pierde.
 *
 * En el teléfono: se envía, se abre el selector de modelos mientras el modelo
 * contesta, se vuelve, y solo quedaba la pregunta. La conversación se
 * desmontaba, y con ella el turno: el texto que iba llegando y el `then` que
 * lo cierra escribían en un componente que ya no existía.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {StyleSheet, TextInput} from 'react-native';

let mockFinish: (() => void) | null = null;

const mockContext = {
  gpu: false,
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    onToken({token: 'Primera parte, '});
    // La respuesta sigue llegando con el chat fuera de la pantalla.
    await new Promise<void>(resolve => {
      mockFinish = resolve;
    });
    onToken({token: 'y el final.'});
    return {
      text: 'Primera parte, y el final.',
      interrupted: false,
      tokens_predicted: 2,
      tokens_evaluated: 10,
      timings: {predicted_per_second: 20, predicted_per_token_ms: 50, prompt_ms: 10},
    };
  }),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_p: any, onProgress?: (p: number) => void) => {
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import App from '../App';
import Conversation from '../src/screens/Conversation';
import Models from '../src/screens/Models';
import {pick} from '@react-native-documents/picker';
import {resetAll} from '../src/lib/storage';
import {loadSession, currentSessionId} from '../src/lib/chats';

/** Solo lo visible: lo oculto con display none no cuenta. */
function visibleText(tree: ReactTestRenderer.ReactTestRenderer): string {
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
    if (StyleSheet.flatten(node.props?.style)?.display === 'none') {
      return '';
    }
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

beforeEach(() => {
  resetAll();
  mockFinish = null;
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/1', name: 'modelo.gguf', size: 1024},
  ]);
});

it('la respuesta que termina con el selector de modelos abierto aparece al volver', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const llm = tree.root.findByType(Conversation).props.llm;
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });

  await ReactTestRenderer.act(async () => {
    // El cuadro de escribir; el buscador del historial lateral también está montado.
    tree.root
      .findAllByType(TextInput)
      .find(t => t.props.testID !== 'history-search')!
      .props.onChangeText('¿qué opinas del dólar?');
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
  expect(visibleText(tree)).toContain('Primera parte');

  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'open-models'}).props.onPress();
  });
  expect(visibleText(tree)).not.toContain('¿qué opinas del dólar?');

  // Termina mientras se ve el selector.
  await ReactTestRenderer.act(async () => {
    mockFinish?.();
  });

  // Atrás: el selector vuelve al chat.
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(Models).props.onClose();
  });

  const text = visibleText(tree);
  expect(text).toContain('¿qué opinas del dólar?');
  expect(text).toContain('Primera parte, y el final.');
  // Y quedó guardada entera, no solo la pregunta.
  const saved = loadSession(currentSessionId());
  expect(saved?.blocks.map((b: any) => b.kind)).toEqual(['user', 'text']);

  await ReactTestRenderer.act(() => tree.unmount());
});

it('abrir una conversación del historial no la vuelve a guardar', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const llm = () => tree.root.findByType(Conversation).props.llm;
  await ReactTestRenderer.act(async () => {
    await llm().pickAndLoadModel();
  });
  await ReactTestRenderer.act(async () => {
    tree.root
      .findAllByType(TextInput)
      .find(t => t.props.testID !== 'history-search')!
      .props.onChangeText('hola');
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
  await ReactTestRenderer.act(async () => {
    mockFinish?.();
  });
  const [before] = llm().listConversations().sessions;
  await ReactTestRenderer.act(async () => {
    llm().newConversation();
  });

  // Una hora después se abre desde el historial.
  const now = jest.spyOn(Date, 'now').mockReturnValue(before.updatedAt + 3_600_000);
  await ReactTestRenderer.act(async () => {
    llm().openConversation(before.id);
  });
  now.mockRestore();

  const after = llm()
    .listConversations()
    .sessions.find((m: any) => m.id === before.id);
  expect(after.updatedAt).toBe(before.updatedAt);
  expect(after.model).toBe(before.model);

  await ReactTestRenderer.act(() => tree.unmount());
});
