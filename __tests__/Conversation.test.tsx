/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Alert} from '../src/lib/dialog';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {loadIndex, saveChatState} from '../src/lib/chats';

/** La pantalla recibe el hook desde el shell, que es donde vive. */
/** El hook del último render, para lo que se pide desde otra pantalla. */
let currentLlm: ReturnType<typeof useLlamaModel>;

function Harness() {
  const llm = useLlamaModel();
  currentLlm = llm;
  return <Conversation llm={llm} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />;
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
    expect(text).toContain('elegir modelo');
    expect(text).toContain('¿En qué te ayudo?');
    expect(text).toContain('Explícame este trozo de código');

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
    expect(input.props.placeholder).toBe('Carga un modelo para empezar');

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
      [{role: 'user', content: 'pregunta'}],
    );

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness />);
    });

    // Plegado: se anuncia, pero no se lee.
    expect(textOf(tree)).toContain('Razonamiento');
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

  it('«nueva» archiva sin preguntar y deja el transcript vacío', async () => {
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
      // El botón está en el historial; la conversación solo recoge el cambio.
      currentLlm.newConversation();
    });

    // Ya no hay nada que confirmar: no se pierde, se archiva.
    expect(spy).not.toHaveBeenCalled();
    expect(textOf(tree)).not.toContain('hola');
    expect(textOf(tree)).toContain('¿En qué te ayudo?');

    const index = loadIndex();
    expect(index.sessions).toHaveLength(1);
    expect(index.sessions[0].title).toBe('hola');

    spy.mockRestore();
    await ReactTestRenderer.act(() => {
      tree.unmount();
    });
  });
});
