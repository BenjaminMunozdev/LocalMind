/**
 * El ajedrez escondido, de punta a punta: /ajedrez lo abre sin pasar por el
 * modelo, y en la pantalla la IA responde con una jugada legal que llega por
 * el hook real hasta llama.rn, con la gramática de jugadas legales.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {TextInput} from 'react-native';

const mockReplies: string[] = [];
const mockContext = {
  gpu: false,
  isJinjaSupported: () => true,
  getFormattedChat: jest.fn(async () => ({prompt: 'ok'})),
  completion: jest.fn(async (_params: any, _onToken: (d: any) => void) => {
    const text = mockReplies.shift() ?? '';
    return {
      text,
      content: text,
      interrupted: false,
      stopped_eos: true,
      tokens_predicted: 1,
      tokens_evaluated: 2,
      timings: {predicted_per_second: 10, predicted_per_token_ms: 100, prompt_ms: 1},
    };
  }),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

/** Si está puesta, la carga espera a que se resuelva. */
const mockLoad: {hold: Promise<void> | null} = {hold: null};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_p: any, onProgress?: (n: number) => void) => {
    if (mockLoad.hold) {
      await mockLoad.hold;
    }
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import Conversation from '../src/screens/Conversation';
import ChessScreen from '../src/screens/Chess';
import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {pick} from '@react-native-documents/picker';

let llm!: UseLlamaModel;

function ChessHarness() {
  const hook = useLlamaModel();
  llm = hook;
  return <ChessScreen llm={hook} onClose={() => {}} />;
}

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
    return walk(node.children);
  };
  return walk(tree.toJSON());
}

async function settle() {
  for (let i = 0; i < 10; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountChess(load = true) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ChessHarness />);
  });
  if (load) {
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
  }
  return tree;
}

async function tap(tree: ReactTestRenderer.ReactTestRenderer, id: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: id}).props.onPress();
  });
  await settle();
}

const moves = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findByProps({testID: 'chess-moves'}).props.children;

beforeEach(() => {
  resetAll();
  mockReplies.length = 0;
  mockContext.completion.mockClear();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://modelo', name: 'modelo.gguf', size: 1024},
  ]);
});

const CHESS_COMMANDS = ['/Ajedrez', '/CHESS'];

describe('/ajedrez y /chess', () => {
  it.each(CHESS_COMMANDS)('%s abre el juego sin el modelo', async command => {
    const onOpenChess = jest.fn();
    function Chat() {
      const hook = useLlamaModel();
      llm = hook;
      return (
        <Conversation
          llm={hook}
          onOpenModels={() => {}}
          onOpenHistory={() => {}} onOpenSettings={() => {}}
          onOpenChess={onOpenChess}
        />
      );
    }
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Chat />);
    });
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    await ReactTestRenderer.act(async () => {
      tree.root.findByType(TextInput).props.onChangeText(command);
    });
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'send'}).props.onPress();
    });

    expect(onOpenChess).toHaveBeenCalledTimes(1);
    expect(mockContext.completion).not.toHaveBeenCalled();
    expect(textOf(tree)).not.toContain(command);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('la partida', () => {
  it('tocando pieza y casilla juegas, y la IA responde por la gramática', async () => {
    const tree = await mountChess();
    mockReplies.push('e5');

    await tap(tree, 'sq-e2');
    await tap(tree, 'sq-e4');

    expect(moves(tree)).toBe('1. e4 e5');
    const params = mockContext.completion.mock.calls[0][0];
    expect(params.grammar).toContain('"e5"');
    expect(params.grammar).not.toContain('"e4"');
    expect(params.n_predict).toBe(12);
    expect(params.enable_thinking).toBe(false);
    // Va aparte del chat: solo el system del ajedrez y la partida.
    expect(params.messages).toHaveLength(2);
    expect(params.messages[1].content).toContain('Partida: 1. e4');
    expect(llm.status).toBe('ready');
    expect(tree.root.findByProps({testID: 'chess-status'}).props.children).toBe(
      'te toca con blancas',
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('escribiendo en español también vale', async () => {
    const tree = await mountChess();
    mockReplies.push('Nc6');
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'chess-input'}).props.onChangeText('Cf3');
    });
    await tap(tree, 'chess-play');
    expect(moves(tree)).toBe('1. Nf3 Nc6');

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'chess-input'}).props.onChangeText('e5');
    });
    await tap(tree, 'chess-play');
    expect(tree.root.findByProps({testID: 'chess-notice'}).props.children).toBe(
      '«e5» no es una jugada legal',
    );
    expect(moves(tree)).toBe('1. Nf3 Nc6');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si la IA no da una jugada legal, se juega una al azar y se dice', async () => {
    const tree = await mountChess();
    mockReplies.push('Ke9', 'no sé', 'Qz1');
    await tap(tree, 'sq-d2');
    await tap(tree, 'sq-d4');

    expect(mockContext.completion).toHaveBeenCalledTimes(3);
    const notice = tree.root.findByProps({testID: 'chess-notice'}).props.children;
    expect(notice).toContain('la IA no dio una jugada válida (respondió «Ke9»)');
    expect(notice).toContain('al azar');
    expect(moves(tree)).toMatch(/^1\. d4 \S+$/);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con negras, la IA abre', async () => {
    const tree = await mountChess();
    mockReplies.push('e4');
    await tap(tree, 'chess-new-b');
    expect(moves(tree)).toBe('1. e4');
    expect(tree.root.findByProps({testID: 'chess-status'}).props.children).toBe(
      'te toca con negras',
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin modelo, se puede mover pero la IA espera y lo dice', async () => {
    const tree = await mountChess(false);
    await tap(tree, 'sq-e2');
    await tap(tree, 'sq-e4');
    expect(moves(tree)).toBe('1. e4');
    expect(mockContext.completion).not.toHaveBeenCalled();
    expect(tree.root.findByProps({testID: 'chess-status'}).props.children).toBe(
      'sin modelo: cárgalo desde el chat',
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con el modelo cargando lo dice, y al terminar la IA juega sola', async () => {
    let finishLoad = () => {};
    mockLoad.hold = new Promise<void>(resolve => {
      finishLoad = resolve;
    });
    const tree = await mountChess(false);
    let loading!: Promise<void>;
    await ReactTestRenderer.act(async () => {
      loading = llm.pickAndLoadModel();
      await settle();
    });
    await tap(tree, 'sq-e2');
    await tap(tree, 'sq-e4');
    expect(tree.root.findByProps({testID: 'chess-status'}).props.children).toBe(
      'cargando modelo.gguf…',
    );

    mockReplies.push('e5');
    await ReactTestRenderer.act(async () => {
      finishLoad();
      await loading;
    });
    await settle();
    expect(moves(tree)).toBe('1. e4 e5');

    mockLoad.hold = null;
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
