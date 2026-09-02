/**
 * Plantilla del modelo (jinja) y separación del razonamiento.
 *
 * Con jinja, llama.rn parsea la salida y entrega `content` y
 * `reasoning_content` por separado. El detalle que importa: ambos llegan
 * ACUMULADOS —parseChatOutput parsea todo el texto generado hasta ese
 * momento—, mientras que `token` es un delta. Confundirlos duplica la
 * respuesta en pantalla.
 *
 * @format
 */

import React, {useEffect} from 'react';
import ReactTestRenderer from 'react-test-renderer';

interface Step {
  token: string;
  content?: string;
  reasoning_content?: string;
}

let mockSteps: Step[] = [];
let mockJinjaOk = true;
const mockParams: any[] = [];

const mockContext = {
  gpu: false,
  isJinjaSupported: () => mockJinjaOk,
  getFormattedChat: jest.fn(async () => {
    if (!mockJinjaOk) {
      throw new Error('template not supported');
    }
    return {prompt: 'ok'};
  }),
  completion: jest.fn(async (params: any, onToken: (d: any) => void) => {
    mockParams.push(params);
    let content = '';
    let reasoning = '';
    // `text` es el texto crudo generado: llama.rn lo devuelve siempre, aunque
    // el parseo de chat no haya producido `content`.
    let raw = '';
    for (const step of mockSteps) {
      raw += step.token;
      if (step.content !== undefined) {
        content = step.content;
      }
      if (step.reasoning_content !== undefined) {
        reasoning = step.reasoning_content;
      }
      onToken({
        token: step.token,
        ...(step.content !== undefined ? {content: step.content} : {}),
        ...(step.reasoning_content !== undefined
          ? {reasoning_content: step.reasoning_content}
          : {}),
      });
    }
    return {
      text: raw,
      content,
      reasoning_content: reasoning,
      interrupted: false,
      stopped_eos: true,
      tokens_predicted: mockSteps.length,
      tokens_evaluated: 3,
      timings: {predicted_per_second: 10, predicted_per_token_ms: 100, prompt_ms: 1},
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

import {useLlamaModel, type UseLlamaModel} from '../src/hooks/useLlamaModel';
import {pick} from '@react-native-documents/picker';
import {resetAll, saveSettings} from '../src/lib/storage';
import {DEFAULT_SETTINGS} from '../src/hooks/useLlamaModel';

let llm!: UseLlamaModel;

function Harness() {
  const hook = useLlamaModel();
  useEffect(() => {
    llm = hook;
  });
  llm = hook;
  return null;
}

async function mountAndLoadModel() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
  return tree;
}

/** Envía y devuelve lo que vio la UI, separado por canal. */
async function send(text: string) {
  const shown: string[] = [];
  const reasoning: string[] = [];
  let out = '';
  await ReactTestRenderer.act(async () => {
    out = await llm.sendMessage(
      text,
      t => shown.push(t),
      undefined,
      acc => reasoning.push(acc),
    );
  });
  return {ui: shown.join(''), reasoning, out};
}

beforeEach(() => {
  resetAll();
  mockParams.length = 0;
  mockSteps = [];
  mockJinjaOk = true;
  jest.clearAllMocks();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://x', name: 'modelo.gguf', size: 1024},
  ]);
});

describe('plantilla del modelo', () => {
  it('usa jinja cuando el .gguf la acepta', async () => {
    const tree = await mountAndLoadModel();
    mockSteps = [{token: 'hola', content: 'hola'}];
    await send('eh');

    expect(llm.usingJinja).toBe(true);
    expect(mockParams[0].jinja).toBe(true);
    // Con plantilla propia, los tokens de fin salen del modelo: la lista a
    // mano se queda en el mínimo.
    expect(mockParams[0].stop).toEqual(['</s>']);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('cae a la ruta heredada si la plantilla no valida, sin dejar de funcionar', async () => {
    mockJinjaOk = false;
    const tree = await mountAndLoadModel();
    mockSteps = [{token: 'hola'}];
    const {ui} = await send('eh');

    expect(llm.usingJinja).toBe(false);
    expect(mockParams[0].jinja).toBeUndefined();
    // Sin plantilla del modelo hacen falta todas las palabras de parada.
    expect(mockParams[0].stop.length).toBeGreaterThan(1);
    expect(ui).toBe('hola');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('pide o no razonamiento según el ajuste', async () => {
    saveSettings({...DEFAULT_SETTINGS, enableThinking: true});
    const tree = await mountAndLoadModel();
    mockSteps = [{token: 'x', content: 'x'}];
    await send('eh');

    expect(mockParams[0].enable_thinking).toBe(true);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('por defecto no lo pide', async () => {
    const tree = await mountAndLoadModel();
    mockSteps = [{token: 'x', content: 'x'}];
    await send('eh');

    expect(mockParams[0].enable_thinking).toBe(false);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('razonamiento', () => {
  it('no se mezcla con la respuesta ni entra en el contexto', async () => {
    const tree = await mountAndLoadModel();
    mockSteps = [
      {token: '<think>', reasoning_content: 'A ver'},
      {token: ' déjame', reasoning_content: 'A ver déjame pensar'},
      {token: '</think>', content: ''},
      {token: 'La', content: 'La'},
      {token: ' respuesta', content: 'La respuesta'},
    ];

    const {ui, reasoning, out} = await send('eh');

    // La UI solo recibe la respuesta.
    expect(ui).toBe('La respuesta');
    expect(out).toBe('La respuesta');
    expect(ui).not.toContain('think');
    expect(ui).not.toContain('déjame');

    // El razonamiento llega por su canal, acumulado.
    expect(reasoning[reasoning.length - 1]).toBe('A ver déjame pensar');

    // Y no vuelve al contexto en el turno siguiente.
    mockSteps = [{token: 'ya', content: 'ya'}];
    await send('otra');
    const historia = JSON.stringify(mockParams[1].messages);
    expect(historia).toContain('La respuesta');
    expect(historia).not.toContain('déjame pensar');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('no duplica texto al tratar el acumulado como si fuera delta', async () => {
    const tree = await mountAndLoadModel();
    mockSteps = [
      {token: 'uno', content: 'uno'},
      {token: ' dos', content: 'uno dos'},
      {token: ' tres', content: 'uno dos tres'},
    ];

    const {ui} = await send('eh');
    expect(ui).toBe('uno dos tres');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('si el parseo parcial nunca llega, el texto final igual aparece', async () => {
    const tree = await mountAndLoadModel();
    // Tokens sin `content`: el parseo parcial falló en todos.
    mockSteps = [{token: 'a'}, {token: 'b'}];

    const {ui} = await send('eh');
    // El resultado final sí trae el contenido; la red de seguridad lo emite.
    expect(ui).toBe('ab');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
