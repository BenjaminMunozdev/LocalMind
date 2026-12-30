/**
 * Pantalla de ajustes.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Settings from '../src/screens/Settings';
import {
  AUTO_CTX,
  AUTO_CTX_LOW,
  DEFAULT_SETTINGS,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';
import {LITERT_AUTO_CTX} from '../src/lib/engines/litert';
import {checkSecret, readSecret} from '../src/lib/secrets';
import {MAX_PROMPT_CHARS} from '../src/lib/prompt';
import {CONTEXT_STEPS, loadSearchApi, saveSearchApi} from '../src/lib/storage';
import {SEARCH_API_SECRET} from '../src/lib/search';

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

function makeLlm(over: Partial<UseLlamaModel> = {}): UseLlamaModel {
  return {
    status: 'ready',
    modelName: 'qwen2.5-coder-7b.gguf',
    error: null,
    loadProgress: 100,
    gpuEnabled: false,
    gpuError: null,
    localRuntime: null,
    acceptsImages: false,
    visionError: null,
    attachMmproj: jest.fn(async () => false),
    detachMmproj: jest.fn(async () => {}),
    reducedLoad: false,
    memoryWarning: null,
    memoryExit: null,
    gpuChoice: null,
    lowMemory: false,
    checkModelFit: jest.fn(async () => null),
    checkGpuStrain: jest.fn(async () => null),
    pickAndLoadModel: jest.fn(async () => {}),
    sendMessage: jest.fn(async () => ''),
    rewindTo: jest.fn(),
    stopGeneration: jest.fn(async () => {}),
    completeAside: jest.fn(),
    releaseModel: jest.fn(async () => {}),
    lastStats: null,
    turnStats: jest.fn(() => null),
    turnSources: jest.fn(() => null),
    contextUsage: null,
    processMemory: null,
    refreshProcessMemory: jest.fn(async () => {}),
    listModels: jest.fn(async () => []),
    modelsVersion: 0,
    deleteModel: jest.fn(async () => {}),
    loadModelByPath: jest.fn(async () => {}),
    settings: DEFAULT_SETTINGS,
    updateSettings: jest.fn(),
    usingJinja: true,
    droppedTurns: 0,
    stoppedInBackground: 0,
    newConversation: jest.fn(),
    openConversation: jest.fn(),
    deleteConversation: jest.fn(),
    setConversationFavorite: jest.fn(),
    listConversations: jest.fn(() => ({
      sessions: [],
      dropped: 0,
      droppedAt: null,
    })),
    currentBlocks: jest.fn(() => []),
    conversationVersion: 0,
    currentConversationId: 'c-1',
    hasConversation: jest.fn(() => false),
    initialBlocks: [],
    persistChat: jest.fn(),
    persistPartial: jest.fn(),
    isInputBlocked: false,
    activeModel: null,
    activeProvider: null,
    conversationLeftDevice: false,
    selectRemoteModel: jest.fn(async () => {}),
    ...over,
  };
}

async function mount(llm: UseLlamaModel, onClose = () => {}) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <Settings llm={llm} onClose={onClose} onOpenProvider={() => {}} />,
    );
  });
  return tree;
}

/** Da ancho al slider, que sin layout no sabe traducir el toque. */
async function layoutSlider(
  tree: ReactTestRenderer.ReactTestRenderer,
  width: number,
) {
  const slider = tree.root.find(
    n => n.props.testID === 'temp-slider' && typeof n.props.onLayout === 'function' && n.props.onResponderGrant,
  );
  await ReactTestRenderer.act(async () => {
    slider.props.onLayout({nativeEvent: {layout: {width, height: 24}}});
  });
  return slider;
}

/** Un toque en x: la pista empieza en pageX 40 de la pantalla. */
async function tap(slider: ReactTestRenderer.ReactTestInstance, x: number) {
  await ReactTestRenderer.act(async () => {
    slider.props.onResponderGrant({nativeEvent: {locationX: x, pageX: 40 + x}});
  });
  await ReactTestRenderer.act(async () => {
    slider.props.onResponderRelease({nativeEvent: {locationX: x, pageX: 40 + x}});
  });
}

it('la nota de privacidad dice lo local, lo remoto y dónde van las claves', async () => {
  const tree = await mount(makeLlm());
  const text = textOf(tree).replace(/\s+/g, ' ');
  expect(text).toContain('Un modelo local (.gguf o .litertlm) corre en el teléfono');
  expect(text).toContain(
    'Con un modelo remoto, cada mensaje viaja a su proveedor junto con toda la conversación.',
  );
  expect(text).toContain('Las claves de API se guardan cifradas con el Keystore');
  expect(text).toContain('las conversaciones, en disco local y sin cifrar');
  await ReactTestRenderer.act(() => tree.unmount());
});

describe('Ajustes', () => {
  it('muestra los tres ajustes y ningún bloque de servidor', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('ajustes');
    expect(text).toContain('temperatura');
    expect(text).toContain('ventana de contexto');
    expect(text).toContain('SYSTEM PROMPT');
    // El artboard traía un servidor HTTP que esta app no tiene.
    expect(text).not.toContain('SERVIDOR LOCAL');
    expect(text).not.toContain('127.0.0.1');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('no promete cifrado que el almacén no hace', async () => {
    const tree = await mount(makeLlm());
    expect(textOf(tree)).not.toContain('cifrado');
    expect(textOf(tree)).toContain('sin cifrar');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('traduce el toque en la barra a una temperatura del paso 0.1', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);
    const slider = await layoutSlider(tree, 200);

    await tap(slider, 100);
    expect(llm.updateSettings).toHaveBeenCalledWith({temperature: 1});

    await tap(slider, 37);
    // 37/200 · 2 = 0.37 → 0.4
    expect(llm.updateSettings).toHaveBeenLastCalledWith({temperature: 0.4});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('recorta el toque fuera de la barra al rango de la hoja', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);
    const slider = await layoutSlider(tree, 200);

    // El hitSlop deja tocar fuera del ancho: el valor se recorta, no se sale.
    await tap(slider, -20);
    expect(llm.updateSettings).toHaveBeenCalledWith({temperature: 0});

    await tap(slider, 260);
    expect(llm.updateSettings).toHaveBeenLastCalledWith({temperature: 2});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('al arrastrar, el valor sigue al dedo y solo se guarda al soltar', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);
    const slider = await layoutSlider(tree, 200);
    const value = () => tree.root.findByProps({testID: 'temp-value'}).props.children;

    await ReactTestRenderer.act(async () => {
      slider.props.onResponderGrant({nativeEvent: {locationX: 20, pageX: 60}});
    });
    // Aunque el dedo salga de la pista, la posición se mide desde su borde.
    await ReactTestRenderer.act(async () => {
      slider.props.onResponderMove({nativeEvent: {locationX: 0, pageX: 190}});
    });
    expect(value()).toBe('1.50');
    expect(llm.updateSettings).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      slider.props.onResponderRelease({nativeEvent: {locationX: 0, pageX: 190}});
    });
    expect(llm.updateSettings).toHaveBeenCalledTimes(1);
    expect(llm.updateSettings).toHaveBeenCalledWith({temperature: 1.5});

    // Si el sistema corta el gesto, vuelve al valor guardado sin tocarlo.
    await ReactTestRenderer.act(async () => {
      slider.props.onResponderGrant({nativeEvent: {locationX: 180, pageX: 220}});
    });
    expect(value()).toBe('1.80');
    await ReactTestRenderer.act(async () => {
      slider.props.onResponderTerminate();
    });
    expect(llm.updateSettings).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el lector de pantalla sube y baja la temperatura de a 0.1', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);
    const slider = await layoutSlider(tree, 200);
    expect(slider.props.accessibilityRole).toBe('adjustable');
    await ReactTestRenderer.act(async () => {
      slider.props.onAccessibilityAction({nativeEvent: {actionName: 'increment'}});
    });
    expect(llm.updateSettings).toHaveBeenLastCalledWith({
      temperature: Math.round((DEFAULT_SETTINGS.temperature + 0.1) * 10) / 10,
    });
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin valor guardado muestra la ventana automática y lo dice', async () => {
    const tree = await mount(makeLlm({lowMemory: false}));
    const text = textOf(tree);

    // La misma que va a cargar el hook, no una que decida la pantalla.
    expect(text).toContain(`${AUTO_CTX / 1024}k`);
    expect(text).toContain(String(AUTO_CTX));
    // Es un techo: la carga lo baja si la memoria libre no alcanza.
    expect(text).toContain('hasta');
    expect(text).toContain('automático: baja si falta memoria libre');
    expect(text).toContain('se aplica al cargar');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con un .litertlm explica cómo usa LiteRT la ventana y la temperatura', async () => {
    const tree = await mount(makeLlm({lowMemory: false, localRuntime: 'litert'}));
    const text = textOf(tree);
    // El automático de LiteRT, no el de llama.rn, y sin la escalera por memoria.
    expect(text).toContain(String(LITERT_AUTO_CTX));
    expect(text).not.toContain('baja si falta memoria libre');
    expect(text).toContain('LiteRT la reserva entera al cargar');
    expect(text).toContain('cambiarla rehace la conversación del motor');
    expect(text).toContain('si no sabe razonar, no cambia nada');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con un .gguf no habla de LiteRT', async () => {
    const tree = await mount(makeLlm({localRuntime: 'llama'}));
    expect(textOf(tree)).not.toContain('LiteRT');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('en un equipo con poca RAM anuncia la ventana reducida', async () => {
    const tree = await mount(makeLlm({lowMemory: true}));
    expect(textOf(tree)).toContain(String(AUTO_CTX_LOW));

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el stepper recorre la escalera y se para en los extremos', async () => {
    const llm = makeLlm({
      settings: {...DEFAULT_SETTINGS, contextTokens: CONTEXT_STEPS[0]},
    });
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'ctx-down'}).props.onPress();
    });
    expect(llm.updateSettings).not.toHaveBeenCalled();

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'ctx-up'}).props.onPress();
    });
    expect(llm.updateSettings).toHaveBeenCalledWith({
      contextTokens: CONTEXT_STEPS[1],
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el tope superior de la escalera no se pasa', async () => {
    const last = CONTEXT_STEPS[CONTEXT_STEPS.length - 1];
    const llm = makeLlm({settings: {...DEFAULT_SETTINGS, contextTokens: last}});
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'ctx-up'}).props.onPress();
    });
    expect(llm.updateSettings).not.toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('edita el system prompt y lo guarda al terminar', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);

    expect(tree.root.findAllByProps({testID: 'prompt-input'})).toHaveLength(0);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'prompt-edit'}).props.onPress();
    });
    const input = tree.root.findByProps({testID: 'prompt-input'});
    expect(input.props.value).toBe(DEFAULT_SETTINGS.systemPrompt);
    expect(input.props.maxLength).toBe(MAX_PROMPT_CHARS);
    expect(textOf(tree)).toContain('listo');

    await ReactTestRenderer.act(async () => {
      input.props.onChangeText('Responde seco y en español.');
    });
    // El recorrido del árbol separa los fragmentos de un mismo Text.
    expect(textOf(tree).replace(/\s+/g, ' ')).toContain(
      `27 / ${MAX_PROMPT_CHARS} car.`,
    );

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'prompt-edit'}).props.onPress();
    });
    expect(llm.updateSettings).toHaveBeenCalledWith({
      systemPrompt: 'Responde seco y en español.',
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un prompt vaciado vuelve al de fábrica en vez de quedarse en nada', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'prompt-edit'}).props.onPress();
    });
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'prompt-input'}).props.onChangeText('   ');
    });
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'prompt-edit'}).props.onPress();
    });

    expect(llm.updateSettings).toHaveBeenCalledWith({
      systemPrompt: DEFAULT_SETTINGS.systemPrompt,
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el razonamiento se puede apagar y encender', async () => {
    const llm = makeLlm();
    const tree = await mount(llm);

    // Por defecto viene apagado: en un teléfono se come la ventana.
    const row = tree.root.find(
      n => n.props.testID === 'thinking-toggle' && n.props.accessibilityRole === 'switch',
    );
    expect(row.props.accessibilityState).toEqual({checked: false});

    await ReactTestRenderer.act(async () => {
      row.props.onPress();
    });
    expect(llm.updateSettings).toHaveBeenCalledWith({enableThinking: true});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('dice la verdad cuando el modelo no acepta su propia plantilla', async () => {
    const tree = await mount(makeLlm({usingJinja: false}));
    expect(textOf(tree)).toContain('no trae plantilla propia');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('avisa de que los ajustes esperan a que haya modelo', async () => {
    const tree = await mount(makeLlm({modelName: null}));
    expect(textOf(tree)).toContain('sin modelo cargado');

    await ReactTestRenderer.act(() => tree.unmount());
  });
  describe('búsqueda web', () => {
    afterEach(() => saveSearchApi(null));

    const press = async (tree: ReactTestRenderer.ReactTestRenderer, id: string) => {
      await ReactTestRenderer.act(async () => {
        await tree.root.findByProps({testID: id}).props.onPress();
      });
    };

    it('por defecto busca sin clave, y tocar recorre you.com, brave, tavily y vuelta', async () => {
      const tree = await mount(makeLlm());
      const value = () => tree.root.findByProps({testID: 'search-api-value'}).props.children.replace('\u200b\u00a0', '');
      expect(value()).toBe('sin clave');
      expect(textOf(tree)).toContain('duckduckgo');

      await press(tree, 'search-api-toggle');
      expect(value()).toBe('api de you.com');
      expect(loadSearchApi()).toBe('you');

      await press(tree, 'search-api-toggle');
      expect(value()).toBe('api de brave');
      expect(loadSearchApi()).toBe('brave');

      await press(tree, 'search-api-toggle');
      expect(value()).toBe('tavily');

      await press(tree, 'search-api-toggle');
      expect(value()).toBe('sin clave');
      expect(loadSearchApi()).toBeNull();

      await ReactTestRenderer.act(() => tree.unmount());
    });

    it('sin clave guardada abre el campo, y guardarla la cifra', async () => {
      saveSearchApi('brave');
      const tree = await mount(makeLlm());
      const input = tree.root.findByProps({testID: 'search-key-input'});
      expect(input.props.secureTextEntry).toBe(true);

      await ReactTestRenderer.act(async () => {
        input.props.onChangeText('  clave-brave  ');
      });
      await press(tree, 'search-key-save');

      expect(await readSecret(SEARCH_API_SECRET.brave)).toEqual({
        state: 'ok',
        value: 'clave-brave',
      });
      expect(tree.root.findAllByProps({testID: 'search-key-input'})).toEqual([]);
      expect(textOf(tree)).toContain('clave guardada');

      // Quitarla vuelve a pedirla.
      await press(tree, 'search-key-remove');
      expect(await checkSecret(SEARCH_API_SECRET.brave)).toBe('absent');
      expect(tree.root.findAllByProps({testID: 'search-key-input'}).length).toBeGreaterThan(0);

      await ReactTestRenderer.act(() => tree.unmount());
    });

    it('una clave vacía no se guarda', async () => {
      saveSearchApi('tavily');
      const tree = await mount(makeLlm());
      await press(tree, 'search-key-save');
      expect(tree.root.findByProps({testID: 'search-key-error'}).props.children).toBe(
        'pega la clave',
      );
      expect(await checkSecret(SEARCH_API_SECRET.tavily)).toBe('absent');
      await ReactTestRenderer.act(() => tree.unmount());
    });
  });
});

describe('respaldo', () => {
  const storage = require('../src/lib/storage');

  beforeEach(() => storage.resetAll());

  it('elige el respaldo entre los favoritos, en orden, y lo quita', async () => {
    const at = Date.now();
    storage.upsertProvider({
      id: 'g',
      name: 'groq',
      baseUrl: 'https://g.example/v1',
      hasKey: false,
      createdAt: at,
    });
    storage.upsertProvider({
      id: 'o',
      name: 'openrouter',
      baseUrl: 'https://o.example/v1',
      hasKey: false,
      createdAt: at,
    });
    storage.setFavorite('g', 'llama', true);
    storage.setFavorite('o', 'models/gemini', true);
    const tree = await mount(makeLlm());

    expect(textOf(tree)).toContain('+ groq · llama');
    await ReactTestRenderer.act(async () => {
      tree.root
        .findByProps({testID: 'fallback-add-o/models/gemini'})
        .props.onPress();
    });
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'fallback-add-g/llama'}).props.onPress();
    });
    expect(textOf(tree)).toContain('1. openrouter · gemini');
    expect(textOf(tree)).toContain('2. groq · llama');
    expect(storage.loadFallbacks()).toEqual([
      {providerId: 'o', modelId: 'models/gemini'},
      {providerId: 'g', modelId: 'llama'},
    ]);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'fallback-remove-0'}).props.onPress();
    });
    expect(storage.loadFallbacks()).toEqual([
      {providerId: 'g', modelId: 'llama'},
    ]);
    expect(textOf(tree)).toContain('+ openrouter · gemini');
  });
});
