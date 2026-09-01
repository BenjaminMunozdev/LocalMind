/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';

/** La pantalla recibe el hook desde el shell, que es donde vive. */
function Harness() {
  const llm = useLlamaModel();
  return <Conversation llm={llm} onOpenModels={() => {}} onOpenSettings={() => {}} />;
}

/** Recoge todos los strings renderizados en el árbol. */
function textOf(tree: ReactTestRenderer.ReactTestRenderer): string {
  const json = tree.toJSON();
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
  return walk(json);
}

describe('Conversación', () => {
  it('monta sin modelo cargado y muestra el estado vacío', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const text = textOf(tree);
    expect(text).toContain('conversación');
    expect(text).toContain('sin mensajes');
    expect(text).toContain('EMPEZAR POR');

    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });

  it('arranca en estado idle con el input habilitado', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    const input = tree.root.findByType(
      require('react-native').TextInput as any,
    );
    expect(input.props.editable).toBe(true);
    expect(input.props.placeholder).toBe('carga un modelo para empezar');

    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });
});
