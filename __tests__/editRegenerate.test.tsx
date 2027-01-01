/**
 * Editar y regenerar mensajes.
 *
 * Regenerar rehace la última respuesta con el mismo mensaje; editar
 * reescribe un mensaje del usuario y borra lo que venía después (si es más
 * de su propia respuesta, primero pregunta). En los dos casos el modelo
 * recibe el historial recortado justo antes del turno.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {TextInput} from 'react-native';
import {Alert} from '../src/lib/dialog';

let mockCall = 0;
const mockContext = {
  gpu: false,
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    const text = `Respuesta ${++mockCall}.`;
    onToken({token: text});
    return {
      text,
      interrupted: false,
      tokens_predicted: 3,
      tokens_evaluated: 20,
      timings: {
        prompt_n: 20,
        prompt_ms: 100,
        prompt_per_second: 200,
        predicted_per_second: 10,
        predicted_per_token_ms: 100,
      },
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
import {pick} from '@react-native-documents/picker';
import Clipboard from '@react-native-clipboard/clipboard';
import {resetAll} from '../src/lib/storage';
import {currentSessionId, loadSession} from '../src/lib/chats';

type Tree = ReactTestRenderer.ReactTestRenderer;

function textOf(tree: Tree): string {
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

// El cuadro de escribir; el buscador del historial lateral también está montado.
const input = (tree: Tree) =>
  tree.root.findAllByType(TextInput).find(t => t.props.testID !== 'history-search')!;

async function ask(tree: Tree, text: string) {
  await ReactTestRenderer.act(async () => {
    input(tree).props.onChangeText(text);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
}

async function mount(): Promise<Tree> {
  let tree!: Tree;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => {
    await tree.root.findByType(Conversation).props.llm.pickAndLoadModel();
  });
  return tree;
}

/** Lo que recibió el motor en la última petición, sin el system prompt. */
function lastRequest(): any[] {
  const calls = mockContext.completion.mock.calls;
  return calls[calls.length - 1][0].messages.slice(1);
}

/** Las burbujas del usuario que se pueden mantener pulsadas, en orden. */
const bubbles = (tree: Tree) =>
  tree.root.findAll(
    n => typeof n.props.testID === 'string' && n.props.testID.startsWith('user-') && n.props.onLongPress,
  );

/** Pulsa el botón `label` del último Alert. */
async function choose(spy: jest.SpyInstance, label: string) {
  const buttons = spy.mock.calls[spy.mock.calls.length - 1][2] as any[];
  const button = buttons.find(b => b.text === label);
  expect(button).toBeDefined();
  await ReactTestRenderer.act(async () => button.onPress());
}

beforeEach(() => {
  resetAll();
  mockCall = 0;
  mockContext.completion.mockClear();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/1', name: 'modelo.gguf', size: 1024},
  ]);
});
afterEach(() => jest.restoreAllMocks());

it('regenerar rehace la última respuesta con el mismo mensaje', async () => {
  const tree = await mount();
  await ask(tree, 'uno');
  await ask(tree, 'dos');

  // Solo la última respuesta se regenera.
  const buttons = tree.root.findAll(n => n.props.testID === 'regenerate' && n.props.onPress);
  expect(buttons).toHaveLength(1);
  await ReactTestRenderer.act(async () => buttons[0].props.onPress());

  // El modelo recibe la conversación hasta la pregunta, sin la respuesta vieja
  // y sin la marca de turno, que es de la app.
  expect(lastRequest()).toEqual([
    {role: 'user', content: 'uno'},
    {role: 'assistant', content: 'Respuesta 1.'},
    {role: 'user', content: 'dos'},
  ]);
  const text = textOf(tree);
  expect(text).toContain('Respuesta 3.');
  expect(text).not.toContain('Respuesta 2.');
  expect(bubbles(tree)).toHaveLength(2);

  // Lo guardado queda igual de limpio.
  const saved = loadSession(currentSessionId())!;
  // El system prompt no se guarda con la conversación.
  expect(saved.messages.map(m => m.content)).toEqual([
    'uno',
    'Respuesta 1.',
    'dos',
    'Respuesta 3.',
  ]);
  expect(saved.blocks.filter(b => b.kind === 'text').map(b => b.text)).toEqual([
    'Respuesta 1.',
    'Respuesta 3.',
  ]);
  await ReactTestRenderer.act(() => tree.unmount());
});

it('editar un mensaje anterior pregunta, y borra lo que venía después', async () => {
  const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const tree = await mount();
  await ask(tree, 'uno');
  await ask(tree, 'dos');

  await ReactTestRenderer.act(async () => bubbles(tree)[0].props.onLongPress());
  expect((spy.mock.calls[0][2] as any[]).map(b => b.text)).toEqual(['cancelar', 'copiar', 'editar']);
  await choose(spy, 'editar');
  // Hay un turno después: se pregunta antes de seguir.
  expect(spy).toHaveBeenCalledTimes(2);
  expect(spy.mock.calls[1][1]).toContain('1 mensaje y su respuesta');
  await choose(spy, 'editar');

  // El texto pasa al cuadro, con la franja de edición.
  expect(tree.root.findAllByProps({testID: 'editing-bar'}).length).toBeGreaterThan(0);
  expect(input(tree).props.value).toBe('uno');

  await ask(tree, 'uno, corregido');
  expect(lastRequest()).toEqual([{role: 'user', content: 'uno, corregido'}]);
  const text = textOf(tree);
  expect(text).toContain('uno, corregido');
  expect(text).toContain('Respuesta 3.');
  for (const gone of ['Respuesta 1.', 'Respuesta 2.', ' dos ']) {
    expect(text).not.toContain(gone);
  }
  expect(tree.root.findAllByProps({testID: 'editing-bar'})).toHaveLength(0);
  await ReactTestRenderer.act(() => tree.unmount());
});

it('editar el último no pregunta, y cancelar lo deja como estaba', async () => {
  const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const tree = await mount();
  await ask(tree, 'uno');

  await ReactTestRenderer.act(async () => bubbles(tree)[0].props.onLongPress());
  await choose(spy, 'editar');
  expect(spy).toHaveBeenCalledTimes(1);
  expect(input(tree).props.value).toBe('uno');

  await ReactTestRenderer.act(async () => {
    tree.root.find(n => n.props.testID === 'cancel-edit' && n.props.onPress).props.onPress();
  });
  expect(tree.root.findAllByProps({testID: 'editing-bar'})).toHaveLength(0);
  expect(input(tree).props.value).toBe('');
  expect(textOf(tree)).toContain('Respuesta 1.');
  expect(mockContext.completion).toHaveBeenCalledTimes(1);

  // Mantener pulsado también copia el mensaje.
  await ReactTestRenderer.act(async () => bubbles(tree)[0].props.onLongPress());
  await choose(spy, 'copiar');
  expect(Clipboard.setString).toHaveBeenCalledWith('uno');
  await ReactTestRenderer.act(() => tree.unmount());
});

it('el aviso de un modelo cargado después sobrevive a regenerar', async () => {
  const tree = await mount();
  await ask(tree, 'uno');
  // Otro modelo cargado detrás de la respuesta: su píldora debe quedarse.
  await ReactTestRenderer.act(async () => {
    await tree.root.findByType(Conversation).props.llm.pickAndLoadModel();
  });
  const pills = () =>
    tree.root.findAll(n => n.props.testID === 'loaded-pill' && !n.props.onPress).length;
  const before = pills();

  await ReactTestRenderer.act(async () => {
    tree.root.find(n => n.props.testID === 'regenerate' && n.props.onPress).props.onPress();
  });
  expect(pills()).toBe(before);
  const text = textOf(tree);
  expect(text).toContain('Respuesta 2.');
  expect(text).not.toContain('Respuesta 1.');
  await ReactTestRenderer.act(() => tree.unmount());
});
