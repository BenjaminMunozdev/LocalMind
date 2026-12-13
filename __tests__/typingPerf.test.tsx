/**
 * Escribir en el cuadro de texto no puede volver a dibujar la conversación.
 *
 * En el teléfono cada letra llegaba con retraso: el texto vivía en la
 * pantalla, así que cada pulsación volvía a renderizar todos los mensajes y a
 * partir otra vez su markdown. Aquí se mide con React.Profiler y contando
 * cuántas veces se parte el markdown mientras se escribe.
 *
 * @format
 */

import React, {Profiler} from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {TextInput} from 'react-native';

const mockSplit = jest.fn();
jest.mock('../src/lib/segments', () => {
  const actual = jest.requireActual('../src/lib/segments');
  return {
    ...actual,
    splitSegments: (text: string) => {
      mockSplit(text);
      return actual.splitSegments(text);
    },
  };
});

import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {saveChatState} from '../src/lib/chats';

const TURNS = 15;
const TYPED = 'hola, qué tal';

/** Conversación de 30 mensajes, con un bloque de código en cada respuesta. */
function seed() {
  const blocks = [];
  for (let i = 0; i < TURNS; i++) {
    blocks.push({id: `u-${i}`, kind: 'user', text: `pregunta ${i}`});
    blocks.push({
      id: `t-${i}`,
      kind: 'text',
      text: `respuesta ${i}\n\`\`\`js\nconst x = ${i};\n\`\`\`\nfin`,
    });
  }
  saveChatState(blocks as any, [{role: 'user', content: 'pregunta'}]);
}

function Harness({onRender}: {onRender: React.ProfilerOnRenderCallback}) {
  const llm = useLlamaModel();
  return (
    <Profiler id="conversation" onRender={onRender}>
      <Conversation llm={llm} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />
    </Profiler>
  );
}

describe('escribir en el cuadro de texto', () => {
  beforeEach(() => {
    resetAll();
    seed();
  });

  it('no vuelve a dibujar los mensajes ni a partir su markdown', async () => {
    let commits = 0;
    let renderMs = 0;
    let measuring = false;
    const onRender: React.ProfilerOnRenderCallback = (_id, _phase, actual) => {
      if (measuring) {
        commits += 1;
        renderMs += actual;
      }
    };

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness onRender={onRender} />);
    });

    mockSplit.mockClear();
    measuring = true;
    // Letra a letra, como el teclado.
    for (let i = 1; i <= TYPED.length; i++) {
      await ReactTestRenderer.act(async () => {
        tree.root.findByType(TextInput).props.onChangeText(TYPED.slice(0, i));
      });
    }
    measuring = false;

    const parses = mockSplit.mock.calls.length;
    console.log(
      `${TYPED.length} letras sobre ${TURNS * 2} mensajes: ` +
        `${commits} commits, ${renderMs.toFixed(1)} ms de render, ` +
        `${parses} veces partido el markdown`,
    );

    expect(tree.root.findByType(TextInput).props.value).toBe(TYPED);
    expect(parses).toBe(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
