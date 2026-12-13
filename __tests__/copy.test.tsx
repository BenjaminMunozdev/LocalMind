/**
 * Copiar respuesta y copiar bloque de código.
 *
 * La app no dejaba sacar nada de la conversación: ni el texto del modelo ni el
 * código que acababa de escribir.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Clipboard from '@react-native-clipboard/clipboard';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {saveChatState} from '../src/lib/chats';

const setString = Clipboard.setString as jest.Mock;

function Harness() {
  const llm = useLlamaModel();
  return (
    <Conversation llm={llm} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />
  );
}

/**
 * `testID` viaja como prop de CopyAction antes de llegar al Pressable, así que
 * hay dos nodos con la misma marca: el que interesa es el que sabe pulsarse.
 */
function press(tree: ReactTestRenderer.ReactTestRenderer, testID: string) {
  const node = tree.root
    .findAllByProps({testID})
    .find(n => typeof n.props.onPress === 'function');
  if (!node) {
    throw new Error(`sin nodo pulsable con testID ${testID}`);
  }
  node.props.onPress();
}

/** El botón es un icono: lo que dice está en su etiqueta accesible. */
function copyLabel(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAllByProps({testID: 'copy-answer'})
    .find(n => typeof n.props.onPress === 'function')!.props.accessibilityLabel;
}

const CODE = ['Mira:', '```js', 'const a = 1;', '```', ''].join('\n');

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

describe('copiar', () => {
  beforeEach(() => {
    resetAll();
    setString.mockClear();
  });

  it('copia la respuesta entera del turno del modelo', async () => {
    saveChatState([{id: 't-1', kind: 'text', text: 'La respuesta'}], [{role: 'user', content: 'pregunta'}]);
    const tree = await mount();

    await ReactTestRenderer.act(async () => {
      press(tree, 'copy-answer');
    });

    expect(setString).toHaveBeenCalledWith('La respuesta');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('confirma la copia y vuelve sola a su sitio', async () => {
    // Solo los temporizadores: con nextTick y microtareas falsas, el render
    // del test siguiente se queda esperando una promesa que nunca avanza.
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
    saveChatState([{id: 't-1', kind: 'text', text: 'La respuesta'}], [{role: 'user', content: 'pregunta'}]);
    const tree = await mount();

    expect(copyLabel(tree)).toBe('copiar');

    await ReactTestRenderer.act(async () => {
      press(tree, 'copy-answer');
    });
    expect(copyLabel(tree)).toBe('copiado');

    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(copyLabel(tree)).toBe('copiar');

    await ReactTestRenderer.act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('copia el bloque de código sin la prosa que lo rodea', async () => {
    saveChatState([{id: 't-1', kind: 'text', text: CODE}], [{role: 'user', content: 'pregunta'}]);
    const tree = await mount();

    await ReactTestRenderer.act(async () => {
      press(tree, 'copy-code');
    });

    const copied = setString.mock.calls[0][0] as string;
    expect(copied).toContain('const a = 1;');
    expect(copied).not.toContain('Mira:');
    expect(copied).not.toContain('```');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el bloque de código ofrece copiar aunque no declare lenguaje', async () => {
    const plain = ['```', 'hola', '```', ''].join('\n');
    saveChatState([{id: 't-1', kind: 'text', text: plain}], [{role: 'user', content: 'pregunta'}]);
    const tree = await mount();

    await ReactTestRenderer.act(async () => {
      press(tree, 'copy-code');
    });
    expect(setString.mock.calls[0][0]).toContain('hola');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
