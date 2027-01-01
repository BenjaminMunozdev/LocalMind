/**
 * Memoria del usuario: guardado, el texto para el prompt, [RECORDAR:…] y
 * su pantalla.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {Alert} from '../src/lib/dialog';
import Memory from '../src/screens/Memory';
import {
  addMemoryItem,
  editMemoryItem,
  loadMemory,
  MAX_MEMORY_ITEM_CHARS,
  MAX_MEMORY_ITEMS,
  removeMemoryItem,
  resetAll,
  saveMemorySwitches,
} from '../src/lib/storage';
import {buildRequest, memoryForTurn, rememberNotice, REMEMBER_INSTRUCTION} from '../src/lib/prompt';
import {CommandInterceptor} from '../src/lib/search/CommandInterceptor';
import type {ChatEngine, ChatMessage, ChatRequest} from '../src/lib/chat/types';
import {createTurnCoordinator} from '../src/lib/turn';

beforeEach(() => resetAll());
afterEach(() => jest.restoreAllMocks());

describe('guardado', () => {
  it('de fábrica: activa, guarda sola y solo local', () => {
    expect(loadMemory()).toEqual({items: [], enabled: true, autoSave: true, remote: false});
  });

  it('agrega, no repite, recorta, edita y borra', () => {
    expect(addMemoryItem('  me llamo   Ana ', 'usuario')).toBeNull();
    expect(addMemoryItem('ME LLAMO ANA', 'ia')).toBe('repetido');
    expect(addMemoryItem('   ', 'ia')).toBe('vacío');
    expect(addMemoryItem('None', 'ia')).toBe('vacío');
    expect(addMemoryItem('user is asking about information in an attached document', 'ia')).toBe('vacío');
    addMemoryItem('x'.repeat(500), 'ia');
    const [first, second] = loadMemory().items;
    expect(first).toMatchObject({text: 'me llamo Ana', by: 'usuario'});
    expect(second.text).toHaveLength(MAX_MEMORY_ITEM_CHARS);

    editMemoryItem(first.id, 'me llamo Ana María');
    expect(loadMemory().items[0].text).toBe('me llamo Ana María');
    editMemoryItem(first.id, '  ');
    removeMemoryItem(second.id);
    expect(loadMemory().items).toEqual([]);
  });

  it('no pasa del tope de datos', () => {
    for (let i = 0; i < MAX_MEMORY_ITEMS; i++) {
      addMemoryItem(`dato ${i}`, 'ia');
    }
    expect(addMemoryItem('uno más', 'ia')).toBe('lleno');
    expect(loadMemory().items).toHaveLength(MAX_MEMORY_ITEMS);
  });
});

describe('prompt', () => {
  const memory = (over = {}) => ({...loadMemory(), items: [{id: '1', text: 'me llamo Ana', by: 'usuario' as const, createdAt: 0}], ...over});

  it('local: los datos y la instrucción de guardar', () => {
    const m = memoryForTurn(memory(), false)!;
    expect(m.prompt).toContain('- me llamo Ana');
    expect(m.prompt).toContain(REMEMBER_INSTRUCTION);
    expect(m.canSave).toBe(true);
  });

  it('un remoto sin permiso no recibe nada; con permiso, todo', () => {
    expect(memoryForTurn(memory(), true)).toBeNull();
    expect(memoryForTurn(memory({remote: true}), true)?.prompt).toContain('me llamo Ana');
  });

  it('apagada no va; sin guardar sola, sin la instrucción', () => {
    expect(memoryForTurn(memory({enabled: false}), false)).toBeNull();
    const m = memoryForTurn(memory({autoSave: false}), false)!;
    expect(m.prompt).not.toContain('[RECORDAR');
    expect(m.canSave).toBe(false);
  });

  it('va al final del system prompt, solo en lo que viaja', () => {
    const history: ChatMessage[] = [{role: 'system', content: 'eres útil'}];
    const req = buildRequest(history, {temperature: 1, enableThinking: false, memory: 'MEMORIA'});
    expect(req.messages[0].content).toBe('eres útil\n\nMEMORIA');
    expect(history[0].content).toBe('eres útil');
  });
});

describe('[RECORDAR:…]', () => {
  it('guarda el dato y la UI ve el aviso, no el comando; el historial, ninguno', () => {
    const shown: string[] = [];
    const remember = jest.fn((fact: string) => rememberNotice(null, fact));
    const i = new CommandInterceptor(t => shown.push(t), jest.fn(), {onRemember: remember});
    i.feed('anotado.\n[RECOR');
    i.feed('DAR: me llamo Ana]\nsigo');
    i.flush();
    expect(remember).toHaveBeenCalledWith('me llamo Ana');
    expect(i.getEmittedText()).toBe('anotado.\n\n> [guardado en memoria: me llamo Ana]\n\nsigo');
    expect(i.getHistoryText()).toBe('anotado.\n\nsigo');
  });

  it('sin onRemember pasa como texto', () => {
    const i = new CommandInterceptor(() => {}, jest.fn());
    i.feed('[RECORDAR: x]');
    i.flush();
    expect(i.getEmittedText()).toBe('[RECORDAR: x]');
  });
});

describe('turno', () => {
  function engine(kind: 'local' | 'remote', answer: string) {
    const requests: ChatRequest[] = [];
    const e = {
      kind,
      acceptsImages: false,
      async complete(req: ChatRequest, onDelta: (d: {content?: string}) => void) {
        requests.push(req);
        onDelta({content: answer});
        return {content: answer, reasoning: '', toolCalls: [], interrupted: false, stopReason: 'eos', contextTokens: 1, timing: {tokensPerSecond: 1, msPerToken: 1, promptMs: 1, tokensPredicted: 1}};
      },
      stop: async () => {},
      whenIdle: async () => {},
      release: async () => {},
    };
    return {engine: e as unknown as ChatEngine, requests};
  }

  function run(kind: 'local' | 'remote', answer: string) {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    const {engine: e, requests} = engine(kind, answer);
    let history: ChatMessage[] = [{role: 'system', content: 'eres útil'}];
    const remember = jest.fn((fact: string) => rememberNotice(addMemoryItem(fact, 'ia'), fact));
    const turn = createTurnCoordinator({
      engine: () => e,
      history: {get: () => history, set: m => (history = m)},
      lowMemory: () => false,
      requestOptions: () => ({temperature: 1, enableThinking: false}),
      search: async () => '',
      modelName: () => 'x',
      onDropped: () => {},
      onStats: () => {},
      onStart: () => {},
      onEnd: () => {},
      memory: en => memoryForTurn(loadMemory(), en.kind === 'remote'),
      remember,
    });
    return {turn, requests, remember};
  }

  it('con un modelo local, la memoria viaja y el modelo guarda', async () => {
    addMemoryItem('vivo en Chile', 'usuario');
    const {turn, requests} = run('local', 'hola Ana [RECORDAR: se llama Ana]');
    const shown = await turn.run({text: 'me llamo Ana', onToken: () => {}});
    expect(requests[0].messages[0].content).toContain('- vivo en Chile');
    expect(shown).toContain('[guardado en memoria: se llama Ana]');
    expect(loadMemory().items.map(i => i.text)).toEqual(['vivo en Chile', 'se llama Ana']);
  });

  it('con un remoto sin permiso, ni viaja ni guarda', async () => {
    addMemoryItem('vivo en Chile', 'usuario');
    const {turn, requests, remember} = run('remote', 'ok [RECORDAR: algo]');
    await turn.run({text: 'hola', onToken: () => {}});
    expect(requests[0].messages[0].content).toBe('eres útil');
    expect(remember).not.toHaveBeenCalled();
  });
});

describe('pantalla', () => {
  /** El Pressable de la fila, no el componente que lo envuelve. */
  const press = (tree: ReactTestRenderer.ReactTestRenderer, testID: string) =>
    tree.root.find(n => n.props.testID === testID && typeof n.props.onPress === 'function').props.onPress();

  async function mount() {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(<Memory onClose={() => {}} />);
    });
    return tree;
  }

  it('usarla con remotos pide permiso con el aviso', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const tree = await mount();
    await act(async () => {
      press(tree, 'memory-remote');
    });
    expect(loadMemory().remote).toBe(false);
    const [, message, buttons] = alert.mock.calls[0] as any;
    expect(message).toContain('no controla ni se hace responsable');
    await act(async () => buttons.find((b: any) => b.text === 'permitir').onPress());
    expect(loadMemory().remote).toBe(true);
    // Quitar el permiso no pregunta.
    await act(async () => {
      press(tree, 'memory-remote');
    });
    expect(loadMemory().remote).toBe(false);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('agrega un dato escrito por el usuario', async () => {
    const tree = await mount();
    await act(async () => {
      tree.root.findByProps({testID: 'memory-input'}).props.onChangeText('prefiero respuestas cortas');
    });
    await act(async () => {
      tree.root.findByProps({testID: 'memory-add'}).props.onPress();
    });
    expect(loadMemory().items[0]).toMatchObject({text: 'prefiero respuestas cortas', by: 'usuario'});
  });

  it('apagar la memoria se guarda', async () => {
    const tree = await mount();
    await act(async () => {
      press(tree, 'memory-enabled');
    });
    expect(loadMemory().enabled).toBe(false);
    saveMemorySwitches({enabled: true});
  });
});
