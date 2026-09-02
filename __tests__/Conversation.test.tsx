/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Alert} from 'react-native';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll, saveChatState} from '../src/lib/storage';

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
  beforeEach(() => {
    resetAll();
  });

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

  it('pinta el razonamiento plegado y lo despliega al tocarlo', async () => {
    saveChatState(
      [
        {id: 'r-1', kind: 'reasoning', text: 'primero esto\ndespués lo otro'},
        {id: 't-1', kind: 'text', text: 'La respuesta'},
      ],
      [],
    );

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    // Plegado: se anuncia y se mide, pero no se lee.
    expect(textOf(tree)).toContain('RAZONAMIENTO');
    expect(textOf(tree)).toContain('2 líneas');
    expect(textOf(tree)).not.toContain('primero esto');
    expect(textOf(tree)).toContain('La respuesta');

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'reasoning-toggle'}).props.onPress();
    });
    expect(textOf(tree)).toContain('primero esto');

    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });

  it('«nueva» confirma antes de borrar y deja el transcript vacío', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    saveChatState(
      [{id: 'u-1', kind: 'user', text: 'hola'}],
      [{role: 'user', content: 'hola'}],
    );

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness />);
    });
    expect(textOf(tree)).toContain('hola');

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'new-conversation'}).props.onPress();
    });

    // Nada se borra hasta confirmar.
    expect(textOf(tree)).toContain('hola');
    const [, , buttons] = spy.mock.calls[0] as any;
    expect(buttons.map((b: any) => b.text)).toEqual(['cancelar', 'borrar']);

    await ReactTestRenderer.act(async () => {
      buttons[1].onPress();
    });
    expect(textOf(tree)).not.toContain('hola');
    expect(textOf(tree)).toContain('sin mensajes');

    spy.mockRestore();
    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });
});
