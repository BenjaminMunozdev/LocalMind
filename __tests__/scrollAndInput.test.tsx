/**
 * Lectura durante la generación y entrada de varias líneas.
 *
 * Dos estorbos de uso real: el desplazamiento arrastraba al fondo en cada
 * token, y la entrada no crecía al escribir más de una línea.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {ScrollView, TextInput} from 'react-native';

/**
 * El mock global de llama.rn solo entiende la ruta antigua de `prompt`; aquí
 * hace falta una completion que de verdad emita tokens y cierre el turno.
 */
const mockContext = {
  gpu: false,
  isJinjaSupported: () => true,
  getFormattedChat: jest.fn(async () => ({prompt: 'ok'})),
  completion: jest.fn(async (_params: any, onToken: (d: any) => void) => {
    onToken({token: 'una', content: 'una'});
    onToken({token: ' respuesta', content: 'una respuesta'});
    return {
      text: 'una respuesta',
      content: 'una respuesta',
      interrupted: false,
      stopped_eos: true,
      tokens_predicted: 2,
      tokens_evaluated: 3,
      timings: {
        predicted_per_second: 10,
        predicted_per_token_ms: 100,
        prompt_ms: 1,
      },
    };
  }),
  stopCompletion: jest.fn(async () => {}),
  release: jest.fn(async () => {}),
};

jest.mock('llama.rn', () => ({
  __esModule: true,
  initLlama: jest.fn(async (_p: any, onProgress?: (n: number) => void) => {
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import Conversation from '../src/screens/Conversation';
import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {saveChatState} from '../src/lib/chats';
import {layout} from '../src/theme';
import {pick} from '@react-native-documents/picker';

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  llm = hook;
  return (
    <Conversation llm={hook} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />
  );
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

/**
 * Un desplazamiento con `slack` píxeles de contenido por debajo del borde.
 * Por defecto es el usuario arrastrando; con `byUser` false es un evento sin
 * dedo, como los que llegan a mitad de la animación hacia el fondo.
 */
function scrollBy(
  tree: ReactTestRenderer.ReactTestRenderer,
  slack: number,
  byUser = true,
) {
  const view = tree.root.findByType(ScrollView);
  if (byUser) {
    view.props.onScrollBeginDrag();
  }
  view.props.onScroll({
    nativeEvent: {
      contentOffset: {x: 0, y: 1400 - slack},
      contentSize: {height: 2000, width: 400},
      layoutMeasurement: {height: 600, width: 400},
    },
  });
  if (byUser) {
    view.props.onScrollEndDrag();
  }
}

/** Carga el modelo del mock y espera a que el hook quede en ready. */
async function loadModel() {
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
}

/** Escribe y envía por el mismo camino que el usuario. */
async function ask(tree: ReactTestRenderer.ReactTestRenderer, text: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(text);
  });
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({testID: 'send'}).props.onPress();
  });
}

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  return tree;
}

describe('lectura durante la generación', () => {
  beforeEach(() => {
    resetAll();
    (pick as jest.Mock).mockResolvedValue([
      {uri: 'content://modelo', name: 'modelo.gguf', size: 1024},
    ]);
    saveChatState([{id: 'u-1', kind: 'user', text: 'hola'}], [{role: 'user', content: 'hola'}]);
  });

  it('pegado al fondo, la respuesta entra sin anunciarse', async () => {
    const tree = await mount();
    await loadModel();

    await ask(tree, 'qué tal');

    expect(textOf(tree)).toContain('qué tal');
    // La respuesta, ya cerrada en el transcript.
    expect(textOf(tree)).toContain('una respuesta');
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('suelta el seguimiento al subir y lo recupera al bajar', async () => {
    const tree = await mount();
    await loadModel();

    // El usuario sube a releer.
    await ReactTestRenderer.act(async () => {
      scrollBy(tree, 1400);
    });
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    // Llega contenido nuevo mientras lee: se anuncia, no se salta.
    await ask(tree, 'qué tal');
    expect(textOf(tree)).toContain('Hay contenido nuevo abajo');

    // Bajar a mano cierra el aviso.
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'jump-to-end'}).props.onPress();
    });
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un scroll sin dedo no suelta el seguimiento aunque el texto vaya por delante', async () => {
    const tree = await mount();
    await loadModel();

    // La animación hacia el fondo informa de una posición que el texto ya
    // dejó atrás: no es que el usuario haya subido.
    await ReactTestRenderer.act(async () => {
      scrollBy(tree, 1400, false);
    });
    await ask(tree, 'qué tal');
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('la inercia de la animación hacia el fondo no suelta el seguimiento', async () => {
    const tree = await mount();
    await loadModel();
    const view = tree.root.findByType(ScrollView);

    // Android: el scrollToEnd animado llega con su propia inercia, sin dedo.
    await ReactTestRenderer.act(async () => {
      view.props.onMomentumScrollBegin();
      scrollBy(tree, 34, false);
      view.props.onMomentumScrollEnd();
    });
    await ask(tree, 'qué tal');
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('la inercia que deja un lanzamiento del dedo sí es del usuario', async () => {
    const tree = await mount();
    await loadModel();
    const view = tree.root.findByType(ScrollView);

    await ReactTestRenderer.act(async () => {
      view.props.onScrollBeginDrag();
      view.props.onScrollEndDrag();
      view.props.onMomentumScrollBegin();
      scrollBy(tree, 1400, false);
      view.props.onMomentumScrollEnd();
    });
    await ask(tree, 'qué tal');
    expect(textOf(tree)).toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('volver al fondo por desplazamiento también cierra el aviso', async () => {
    const tree = await mount();
    await loadModel();

    await ReactTestRenderer.act(async () => {
      scrollBy(tree, 1400);
    });
    await ask(tree, 'qué tal');
    expect(textOf(tree)).toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(async () => {
      scrollBy(tree, 0);
    });
    expect(textOf(tree)).not.toContain('Hay contenido nuevo abajo');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('entrada', () => {
  beforeEach(() => {
    resetAll();
  });

  it('crece hacia arriba con un tope, y el retorno sigue enviando', async () => {
    const tree = await mount();
    const input = tree.root.findByType(TextInput);

    expect(input.props.multiline).toBe(true);
    // Multiline sin salto de línea en el retorno: envía, como antes.
    expect(input.props.submitBehavior).toBe('submit');
    expect(typeof input.props.onSubmitEditing).toBe('function');

    const style = Array.isArray(input.props.style)
      ? Object.assign({}, ...input.props.style)
      : input.props.style;
    expect(style.maxHeight).toBe(layout.composer.inputMaxHeight);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
