/**
 * Negrita, cursiva y código en línea en las respuestas, y el aviso de
 * búsqueda como indicador de estado.
 *
 * Caso real (Gemma 4 E4B, LiteRT, con búsqueda): la pantalla mostraba
 * «> [Buscando información web...]» y «**Javokhir Sindarov**» tal cual.
 *
 * @format
 */

import React from 'react';
import {StyleSheet} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {saveChatState} from '../src/lib/chats';
import {SEARCH_FEEDBACK} from '../src/lib/search';
import {fontFamily} from '../src/theme';

function Harness() {
  const llm = useLlamaModel();
  return (
    <Conversation llm={llm} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />
  );
}

async function mountWith(answer: string) {
  resetAll();
  saveChatState(
    [
      {id: 'u-1', kind: 'user', text: 'quién ganó el mundial de ajedrez 2026'},
      {id: 't-1', kind: 'text', text: answer},
    ],
    [{role: 'user', content: 'quién ganó el mundial de ajedrez 2026'}],
  );
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

/** Todo el texto que se ve en pantalla, junto. */
function screenText(tree: ReactTestRenderer.ReactTestRenderer): string {
  const walk = (node: any): string => {
    if (node == null) {
      return '';
    }
    if (typeof node === 'string') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(walk).join('');
    }
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

/** El nodo <Text> cuyo contenido es exactamente `text`. */
function textNode(tree: ReactTestRenderer.ReactTestRenderer, text: string) {
  const hits = tree.root.findAll(
    n => (n.type as any) === 'Text' && n.props.children === text,
  );
  expect(hits).toHaveLength(1);
  return StyleSheet.flatten(hits[0].props.style) ?? {};
}

describe('markdown en línea', () => {
  it('con búsqueda: la negrita se aplica y el aviso es un estado, no «> [»', async () => {
    const tree = await mountWith(
      SEARCH_FEEDBACK +
        'El campeonato mundial de ajedrez de la FIDE 2026 fue ganado por **Javokhir Sindarov**.',
    );
    const text = screenText(tree);

    expect(text).not.toContain('**');
    expect(text).not.toContain('> [');
    expect(textNode(tree, 'Javokhir Sindarov').fontFamily).toBe(fontFamily.semibold);

    const notice = tree.root.findAll(
      n => (n.type as any) === 'Text' && n.props.testID === 'answer-notice',
    );
    expect(notice).toHaveLength(1);
    expect(notice[0].props.children).toBe('Buscando información web...');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin búsqueda: negrita, cursiva y código en línea', async () => {
    const tree = await mountWith('Usa **siempre** la *misma* clave: `MAX_SESSIONS`.');

    expect(screenText(tree)).toContain('Usa siempre la misma clave: MAX_SESSIONS.');
    expect(textNode(tree, 'siempre').fontFamily).toBe(fontFamily.semibold);
    expect(textNode(tree, 'misma').fontStyle).toBe('italic');
    expect(textNode(tree, 'MAX_SESSIONS').fontFamily).toBe(fontFamily.mono);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('lo que no es marca queda como está', async () => {
    const tree = await mountWith('2 * 3 * 4 = 24, y un ** suelto sin cerrar');
    expect(screenText(tree)).toContain('2 * 3 * 4 = 24, y un ** suelto sin cerrar');
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
