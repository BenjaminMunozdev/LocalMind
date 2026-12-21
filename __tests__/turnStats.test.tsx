/**
 * Cada respuesta guarda su lectura y su escritura.
 *
 * Antes solo la última respuesta mostraba métricas, y solo la escritura y los
 * segundos de lectura: sin saber cuántos tokens leyó el modelo, 55 s de espera
 * no decían si releyó la conversación entera o si iba lento. Ahora cada
 * respuesta conserva las suyas, también al reabrir la conversación.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {TextInput} from 'react-native';

/** Timings de cada completion, en orden. */
const mockTimings = [
  {
    prompt_n: 194,
    prompt_ms: 17600,
    prompt_per_second: 11.02,
    predicted_per_second: 5.8,
    predicted_per_token_ms: 172.4,
  },
  {
    prompt_n: 15,
    prompt_ms: 1400,
    prompt_per_second: 10.7,
    predicted_per_second: 12.3,
    predicted_per_token_ms: 81.3,
  },
];
let mockCall = 0;
let mockFinish: (() => void) | null = null;

const mockContext = {
  gpu: false,
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    const timings = mockTimings[mockCall];
    const text = `Respuesta ${++mockCall}.`;
    if (mockCall === 1) {
      // La primera espera a que el test mire la pantalla mientras lee.
      await new Promise<void>(resolve => {
        mockFinish = resolve;
      });
    }
    onToken({token: text});
    return {
      text,
      interrupted: false,
      tokens_predicted: 22,
      tokens_evaluated: 200,
      timings,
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

let mockSearchDone: ((text: string) => void) | null = null;
jest.mock('../src/lib/search/service', () => ({
  PAGE_CHARS_SLOW: 600,
  PAGE_CHARS_FAST: 2400,
  SNIPPET_CHARS_SLOW: 160,
  SNIPPET_CHARS_FAST: 280,
  searchFailure: jest.requireActual('../src/lib/search/service').searchFailure,
  ejecutarBusqueda: jest.fn(
    () =>
      new Promise<string>(resolve => {
        mockSearchDone = resolve;
      }),
  ),
}));

import App from '../App';
import Conversation from '../src/screens/Conversation';
import {pick} from '@react-native-documents/picker';
import {resetAll} from '../src/lib/storage';
import {currentSessionId, loadSession, saveChatState} from '../src/lib/chats';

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

async function ask(tree: ReactTestRenderer.ReactTestRenderer, text: string) {
  await ReactTestRenderer.act(async () => {
    // El cuadro de escribir; el buscador del historial lateral también está montado.
    tree.root
      .findAllByType(TextInput)
      .find(t => t.props.testID !== 'history-search')!
      .props.onChangeText(text);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
}

beforeEach(() => {
  resetAll();
  mockCall = 0;
  mockFinish = null;
  mockSearchDone = null;
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/1', name: 'modelo.gguf', size: 1024},
  ]);
});

it('cada respuesta muestra y guarda su lectura y su escritura', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(async () => {
    await tree.root.findByType(Conversation).props.llm.pickAndLoadModel();
  });

  await ask(tree, 'hola');
  // Mientras lee el mensaje no hay tokens: se dice que lee, no «0 tok/s».
  expect(textOf(tree)).toContain('leyendo · ');
  expect(textOf(tree)).not.toContain('0.0 tok/s');
  await ReactTestRenderer.act(async () => {
    mockFinish?.();
  });

  await ask(tree, 'dime un dato curioso');

  // Bajo cada respuesta, la velocidad de escritura en una píldora.
  const pills = tree.root.findAll(
    n => n.props.testID === 'speed-pill' && n.props.onPress,
  );
  expect(pills.map(p => p.props.accessibilityLabel)).toEqual([
    '5.8 tok/s, métricas',
    '12 tok/s, métricas',
  ]);
  // Al tocarlas se despliega lo medido; al tocar otra vez, se pliega.
  await ReactTestRenderer.act(async () => pills.forEach(p => p.props.onPress()));
  const text = textOf(tree);
  expect(text).toContain('lectura 194 tok · 11 tok/s · 17.6 s');
  expect(text).toContain('escritura 22 tok · 5.8 tok/s · 3.8 s');
  // La segunda solo leyó lo nuevo, y la primera conserva sus cifras.
  expect(text).toContain('lectura 15 tok · 11 tok/s · 1.4 s');
  expect(text).toContain('escritura 22 tok · 12 tok/s · 1.8 s');
  await ReactTestRenderer.act(async () => pills[0].props.onPress());
  expect(textOf(tree)).not.toContain('lectura 194 tok');
  expect(textOf(tree)).toContain('lectura 15 tok');

  const saved = loadSession(currentSessionId());
  const answers = saved!.blocks.filter(b => b.kind === 'text');
  expect(answers.map(b => b.stats?.promptTokens)).toEqual([194, 15]);
  expect(answers.map(b => b.stats?.tokensPerSecond)).toEqual([5.8, 12.3]);

  await ReactTestRenderer.act(() => tree.unmount());
});

it('las respuestas guardadas sin métricas, o con unas rotas, se abren sin ellas', async () => {
  saveChatState(
    [
      {id: 'u-1', kind: 'user', text: 'pregunta vieja'},
      {id: 't-1', kind: 'text', text: 'respuesta de antes'},
      {id: 'u-2', kind: 'user', text: 'otra'},
      {id: 't-2', kind: 'text', text: 'respuesta rara', stats: {promptMs: 'x'} as any},
    ],
    [
      {role: 'user', content: 'pregunta vieja'},
      {role: 'assistant', content: 'respuesta de antes'},
      {role: 'user', content: 'otra'},
      {role: 'assistant', content: 'respuesta rara'},
    ],
  );
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const text = textOf(tree);
  expect(text).toContain('respuesta de antes');
  expect(text).toContain('respuesta rara');
  expect(text).not.toContain('lectura');
  expect(text).not.toContain('escritura');
  await ReactTestRenderer.act(() => tree.unmount());
});

it('el aviso de carga es una píldora, también en las conversaciones viejas', async () => {
  saveChatState(
    [
      {
        id: 's-1',
        kind: 'system',
        level: 'success',
        text: 'modelo cargado · gemma.litertlm · LiteRT · cpu',
        loaded: {model: 'gemma', engine: 'LiteRT', device: 'cpu'},
        notes: ['la GPU falló: sin OpenCL'],
      },
      {id: 'u-1', kind: 'user', text: 'pregunta'},
      {
        id: 't-1',
        kind: 'text',
        text: 'respuesta',
        imagesModel: 'gemma.litertlm',
        stats: {
          tokensPerSecond: 8.6,
          msPerToken: 116,
          promptMs: 4500,
          tokensPredicted: 23,
          promptTokens: 228,
          promptPerSecond: 59,
          partial: false,
          stopReason: 'eos',
          origin: 'local',
          tokensKnown: true,
        },
      },
      // De antes de la píldora: solo el texto.
      {id: 's-2', kind: 'system', level: 'success', text: 'modelo cargado · q.gguf · gpu'},
    ],
    [
      {role: 'user', content: 'pregunta'},
      {role: 'assistant', content: 'respuesta'},
    ],
  );
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const pills = tree.root.findAll(n => n.props.testID === 'loaded-pill' && !n.props.onPress);
  expect(pills.length).toBeGreaterThanOrEqual(2);
  const text = textOf(tree);
  expect(text).toContain('gemma · LiteRT · cpu');
  expect(text).toContain('la GPU falló: sin OpenCL');
  expect(text).toContain('q · llama.cpp · gpu');
  expect(text).not.toContain('modelo cargado');

  // La tarjeta de métricas dice que leía imágenes, y con qué modelo.
  await ReactTestRenderer.act(async () => {
    tree.root
      .find(n => n.props.testID === 'speed-pill' && n.props.onPress)
      .props.onPress();
  });
  expect(textOf(tree)).toContain('lee imágenes · gemma.litertlm');
  await ReactTestRenderer.act(() => tree.unmount());
});

it('el aviso de búsqueda no cuenta como token ni arranca el cronómetro', async () => {
  jest.useFakeTimers();
  try {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    await ReactTestRenderer.act(async () => {
      await tree.root.findByType(Conversation).props.llm.pickAndLoadModel();
    });

    await ask(tree, '¿a cuánto está el dólar hoy?');
    expect(textOf(tree)).toContain('Buscando información web');
    // Busca y después lee: ni «tok/s» ni segundos de escritura todavía.
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(textOf(tree)).toContain('leyendo · 3.0 s');
    expect(textOf(tree)).not.toContain('tok/s');

    await ReactTestRenderer.act(async () => {
      mockSearchDone?.('Resultados: el dólar está a 1.022 pesos');
    });
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(2000);
    });
    // La espera sigue contando desde el aviso (búsqueda + lectura), sin tok/s.
    expect(textOf(tree)).toContain('leyendo · 5.0 s');
    expect(textOf(tree)).not.toContain('tok/s');

    await ReactTestRenderer.act(async () => {
      mockFinish?.();
    });
    await ReactTestRenderer.act(() => tree.unmount());
  } finally {
    jest.useRealTimers();
  }
});
