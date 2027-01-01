/**
 * Pantalla de historial.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Alert} from '../src/lib/dialog';
import History from '../src/screens/History';
import {DEFAULT_SETTINGS, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import type {ChatIndex} from '../src/lib/chats';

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

const HOUR = 3_600_000;
// Jueves 17 de diciembre de 2026, 16:00: los grupos por fecha no dependen de
// la hora a la que corran las pruebas.
const now = new Date(2026, 11, 17, 16, 0).getTime();

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

const INDEX: ChatIndex = {
  sessions: [
    {
      id: 'c-2',
      title: 'por qué se come la memoria',
      updatedAt: now - HOUR,
      blocks: 8,
      bytes: 12 * 1024,
      model: 'qwen.gguf',
    },
    {
      id: 'c-1',
      title: 'resumen del contrato',
      updatedAt: now - 30 * HOUR,
      blocks: 4,
      bytes: 6 * 1024,
      model: 'phi.gguf',
    },
  ],
  dropped: 0,
  droppedAt: null,
};

function makeLlm(index: ChatIndex = INDEX): UseLlamaModel {
  return {
    status: 'ready',
    modelName: 'qwen.gguf',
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
    listConversations: jest.fn(() => index),
    currentBlocks: jest.fn(() => []),
    conversationVersion: 0,
    currentConversationId: 'c-2',
    hasConversation: jest.fn(() => false),
    initialBlocks: [],
    persistChat: jest.fn(),
    persistPartial: jest.fn(),
    isInputBlocked: false,
    activeModel: null,
    activeProvider: null,
    conversationLeftDevice: false,
    selectRemoteModel: jest.fn(async () => {}),
  };
}

async function mount(llm: UseLlamaModel, onClose = () => {}) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<History llm={llm} onClose={onClose} />);
  });
  return tree;
}

describe('Historial', () => {
  it('resume el gasto en la cabecera y lista de más reciente a más antigua', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('2 conversaciones');
    expect(text).toContain('18 KB de 2.0 MB');
    expect(text.indexOf('por qué se come')).toBeLessThan(
      text.indexOf('resumen del contrato'),
    );

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('anota mensajes, modelo sin extensión y cuándo fue, y marca la abierta', async () => {
    const tree = await mount(makeLlm());
    const text = textOf(tree);

    expect(text).toContain('8 mensajes · qwen');
    expect(text).not.toContain('qwen.gguf');
    // Hoy hace una hora: la hora. Ayer: el día abreviado.
    expect(text).toContain('15:00');
    expect(text).toContain('mié');
    const open = tree.root.findAll(
      n => n.props.accessibilityState?.selected === true && n.props.onLongPress,
    );
    expect(open.map(n => n.props.testID)).toEqual(['session-c-2']);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una conversación remota dice que salió del dispositivo', async () => {
    const tree = await mount(
      makeLlm({
        ...INDEX,
        sessions: [
          {
            ...INDEX.sessions[0],
            model: 'anthropic/claude-sonnet-4.5',
            provider: {id: 'p1', name: 'openrouter'},
            leftDevice: true,
          },
          // Volvió a un .gguf después: la marca se queda, el proveedor no.
          {...INDEX.sessions[1], leftDevice: true},
        ],
      }),
    );
    const text = textOf(tree);
    expect(text).toContain(
      '8 mensajes · anthropic/claude-sonnet-4.5 · salió del dispositivo',
    );
    expect(text).toContain('4 mensajes · phi · salió del dispositivo');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el modelo va sin extensión, motor ni dispositivo', async () => {
    const tree = await mount(
      makeLlm({
        ...INDEX,
        sessions: [
          {
            ...INDEX.sessions[0],
            model: 'gemma-4-E2B-it.litertlm',
            engine: {runtime: 'litert', backend: 'gpu'},
          },
          {...INDEX.sessions[1], engine: {runtime: 'llama', backend: 'cpu'}},
        ],
      }),
    );
    const text = textOf(tree);
    expect(text).toContain('8 mensajes · gemma-4-E2B-it');
    expect(text).toContain('4 mensajes · phi');
    expect(text).not.toContain('LiteRT');
    expect(text).not.toContain('llama.cpp');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('una conversación solo local no se marca', async () => {
    const tree = await mount(makeLlm());
    expect(textOf(tree)).not.toContain('salió del dispositivo');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('al asomar relee la lista: sale la que se está escribiendo', async () => {
    const llm = makeLlm();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<History llm={llm} onClose={() => {}} reveal={0} />);
    });
    const before = (llm.listConversations as jest.Mock).mock.calls.length;
    await ReactTestRenderer.act(async () => {
      tree.update(<History llm={llm} onClose={() => {}} reveal={1} />);
    });
    expect((llm.listConversations as jest.Mock).mock.calls.length).toBe(before + 1);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('abrir una conversación la carga y cierra la pantalla', async () => {
    const llm = makeLlm();
    const onClose = jest.fn();
    const tree = await mount(llm, onClose);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'session-c-1'}).props.onPress();
    });

    expect(llm.openConversation).toHaveBeenCalledWith('c-1');
    expect(onClose).toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar pide confirmación, y el pie dice cómo llegar a las opciones', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm();
    const tree = await mount(llm);
    const row = tree.root.findByProps({testID: 'session-c-1'});

    expect(textOf(tree)).toContain(
      'mantén pulsada una fila para marcarla como favorita, exportarla o borrarla',
    );

    await ReactTestRenderer.act(async () => {
      row.props.onLongPress();
    });
    const [, , options] = spy.mock.calls[0] as any;
    expect(options.map((b: any) => b.text)).toEqual(['borrar', 'exportar', '★ favorito']);
    await ReactTestRenderer.act(async () => {
      options[0].onPress();
    });
    expect(llm.deleteConversation).not.toHaveBeenCalled();

    const [, , buttons] = spy.mock.calls[1] as any;
    expect(buttons.map((b: any) => b.text)).toEqual(['cancelar', 'borrar']);
    await ReactTestRenderer.act(async () => {
      buttons[1].onPress();
    });
    expect(llm.deleteConversation).toHaveBeenCalledWith('c-1');

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar todo pide confirmación y deja las favoritas', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const index: ChatIndex = {
      ...INDEX,
      sessions: [...INDEX.sessions, {...INDEX.sessions[1], id: 'c-0', favorite: true}],
    };
    const llm = makeLlm(index);
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'delete-all'}).props.onPress();
    });
    const [, message, buttons] = spy.mock.calls[0] as any;
    expect(message).toContain('se borran del dispositivo: 2');
    expect(message).toContain('favoritas que se quedan: 1');
    expect(llm.deleteConversation).not.toHaveBeenCalled();
    await ReactTestRenderer.act(async () => {
      buttons[1].onPress();
    });
    expect(jest.mocked(llm.deleteConversation).mock.calls).toEqual([['c-2'], ['c-1']]);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar todo espera a que termine la respuesta y no sale si no hay qué borrar', async () => {
    const busy = await mount({...makeLlm(), status: 'generating'});
    expect(busy.root.findByProps({testID: 'delete-all'}).props.disabled).toBe(true);
    const onlyFavorites = INDEX.sessions.map(m => ({...m, favorite: true}));
    for (const sessions of [[], onlyFavorites]) {
      const tree = await mount(makeLlm({...INDEX, sessions}));
      expect(tree.root.findAllByProps({testID: 'delete-all'})).toHaveLength(0);
      await ReactTestRenderer.act(() => tree.unmount());
    }
    await ReactTestRenderer.act(() => busy.unmount());
  });

  it('mantener pulsada una fila la marca como favorita', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const llm = makeLlm();
    const tree = await mount(llm);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'session-c-1'}).props.onLongPress();
    });
    const [, , options] = spy.mock.calls[0] as any;
    await ReactTestRenderer.act(async () => {
      options[2].onPress();
    });
    expect(llm.setConversationFavorite).toHaveBeenCalledWith('c-1', true);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('los favoritos van arriba, con su estrella, y se pueden quitar', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const index: ChatIndex = {
      ...INDEX,
      sessions: [INDEX.sessions[0], {...INDEX.sessions[1], favorite: true}],
    };
    const llm = makeLlm(index);
    const tree = await mount(llm);
    const text = textOf(tree);

    // La favorita es la más antigua, pero sale primero.
    expect(text.indexOf('FAVORITAS')).toBeLessThan(text.indexOf('★ resumen del contrato'));
    expect(text.indexOf('★ resumen del contrato')).toBeLessThan(text.indexOf('HOY'));
    expect(text.indexOf('HOY')).toBeLessThan(text.indexOf('por qué se come la memoria'));
    expect(text).not.toContain('ESTA SEMANA');

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'session-c-1'}).props.onLongPress();
    });
    const [, , options] = spy.mock.calls[0] as any;
    expect(options[2].text).toBe('quitar de favoritos');
    await ReactTestRenderer.act(async () => {
      options[2].onPress();
    });
    expect(llm.setConversationFavorite).toHaveBeenCalledWith('c-1', false);

    spy.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin favoritas, solo los grupos por fecha: hoy, esta semana y antes', async () => {
    const tree = await mount(
      makeLlm({
        ...INDEX,
        sessions: [
          ...INDEX.sessions,
          {...INDEX.sessions[1], id: 'c-0', title: 'de hace un mes', updatedAt: now - 30 * 24 * HOUR},
        ],
      }),
    );
    const text = textOf(tree);
    expect(text).not.toContain('FAVORITAS');
    expect(text.indexOf('HOY')).toBeLessThan(text.indexOf('por qué se come'));
    expect(text.indexOf('ESTA SEMANA')).toBeLessThan(text.indexOf('resumen del contrato'));
    expect(text.indexOf('ANTES')).toBeLessThan(text.indexOf('de hace un mes'));
    expect(text).toContain('17 nov');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('dice cuántas se descartaron por tope, en vez de callárselo', async () => {
    const tree = await mount(
      makeLlm({...INDEX, dropped: 3, droppedAt: now - 2 * HOUR}),
    );
    const text = textOf(tree);

    expect(text).toContain('3 conversaciones antiguas salieron');
    expect(text).toContain('hace 2 h');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin nada guardado explica cuándo se guardan', async () => {
    const tree = await mount(
      makeLlm({sessions: [], dropped: 0, droppedAt: null}),
    );
    const text = textOf(tree);

    expect(text).toContain('0 conversaciones');
    expect(text).toContain('0 KB de 2.0 MB');
    expect(text).toContain('Ninguna conversación guardada');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el buscador filtra por título, sin mirar mayúsculas ni tildes', async () => {
    const tree = await mount(makeLlm());
    const search = tree.root.findByProps({testID: 'history-search'});
    await ReactTestRenderer.act(async () => {
      search.props.onChangeText('POR QUE');
    });
    let text = textOf(tree);
    expect(text).toContain('por qué se come la memoria');
    expect(text).not.toContain('resumen del contrato');

    await ReactTestRenderer.act(async () => {
      search.props.onChangeText('nada parecido');
    });
    text = textOf(tree);
    expect(text).toContain('ninguna conversación con «nada parecido»');
    // El pie sigue contando todas.
    expect(text).toContain('2 conversaciones');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('«nueva conversación» archiva la abierta y vuelve al chat', async () => {
    const onClose = jest.fn();
    const llm = {...makeLlm(), hasConversation: jest.fn(() => true)};
    const tree = await mount(llm, onClose);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'new-conversation'}).props.onPress();
    });
    expect(llm.newConversation).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('con la abierta vacía, solo vuelve', async () => {
    const onClose = jest.fn();
    const llm = makeLlm();
    const tree = await mount(llm, onClose);

    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'new-conversation'}).props.onPress();
    });
    expect(llm.newConversation).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
