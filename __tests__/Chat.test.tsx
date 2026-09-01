/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Chat from '../src/components/Chat';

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

describe('Chat', () => {
  it('monta sin modelo cargado y muestra el estado vacío', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Chat />);
    });

    const text = textOf(tree);
    expect(text).toContain('Local Mind');
    expect(text).toContain('toca para cargar modelo');
    expect(text).toContain('sin modelo');

    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });

  it('arranca en estado idle con el input habilitado', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<Chat />);
    });

    const input = tree.root.findByType(
      require('react-native').TextInput as any,
    );
    expect(input.props.editable).toBe(true);
    expect(input.props.placeholder).toBe('Carga un modelo para comenzar…');

    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });
});
