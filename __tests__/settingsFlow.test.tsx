/**
 * Los ajustes llegan al motor.
 *
 * Persistirlos no basta: la temperatura tiene que viajar en cada completion,
 * la ventana de contexto en el init del modelo, y el system prompt tiene que
 * sustituirse en la posición 0 del historial sin arrastrar los turnos de
 * debajo. Eso último es lo más fácil de romper y lo más difícil de notar en
 * uso: el modelo sigue respondiendo, solo que con el prompt viejo o con la
 * conversación descabezada.
 *
 * @format
 */

import React, {useEffect} from 'react';
import ReactTestRenderer from 'react-test-renderer';

/* ─── Contexto llama.rn falso ─── */

interface CompletionCall {
  messages: Array<{role: string; content: string}>;
  temperature: number;
}

const mockCompletionCalls: CompletionCall[] = [];

const mockContext = {
  gpu: false,
  completion: jest.fn(async (params: any, onToken: (d: any) => void) => {
    // Copia profunda a propósito: el hook pasa una copia superficial del
    // historial, así que guardar la referencia dejaría ver mutaciones
    // posteriores y el test mentiría sobre lo que se envió.
    mockCompletionCalls.push(
      JSON.parse(
        JSON.stringify({
          messages: params.messages,
          temperature: params.temperature,
        }),
      ),
    );
    onToken({token: 'ok'});
    return {
      text: 'ok',
      interrupted: false,
      tokens_predicted: 1,
      tokens_evaluated: 5,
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
  initLlama: jest.fn(async (_params: any, onProgress?: (p: number) => void) => {
    onProgress?.(100);
    return mockContext;
  }),
  releaseAllLlama: jest.fn(async () => {}),
}));

import {initLlama} from 'llama.rn';
import {
  DEFAULT_SETTINGS,
  useLlamaModel,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';
import {pickSingle} from 'react-native-document-picker';
import DeviceInfo from 'react-native-device-info';
import {resetAll, saveSettings} from '../src/lib/storage';

/* ─── Harness ─── */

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
  // act asíncrono: el efecto de arranque consulta la RAM y actualiza estado
  // al resolverse, así que el montaje tiene que esperar a esa cola.
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Harness />);
  });
  await ReactTestRenderer.act(async () => {
    await llm.pickAndLoadModel();
  });
  expect(llm.status).toBe('ready');
  return tree;
}

async function send(text: string) {
  await ReactTestRenderer.act(async () => {
    await llm.sendMessage(text, () => {});
  });
}

const initParams = () =>
  (initLlama as jest.Mock).mock.calls.map(call => call[0]);

beforeEach(() => {
  resetAll();
  mockCompletionCalls.length = 0;
  jest.clearAllMocks();
  (pickSingle as jest.Mock).mockResolvedValue({
    uri: 'content://downloads/1',
    name: 'modelo.gguf',
    fileCopyUri: null,
    size: 1024,
  });
});

describe('system prompt', () => {
  it('siembra el historial con el prompt guardado, no con el de fábrica', async () => {
    saveSettings({...DEFAULT_SETTINGS, systemPrompt: 'PROMPT GUARDADO'});

    const tree = await mountAndLoadModel();
    await send('hola');

    expect(mockCompletionCalls[0].messages[0]).toEqual({
      role: 'system',
      content: 'PROMPT GUARDADO',
    });

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('se sustituye en sitio sin tocar los turnos de debajo', async () => {
    const tree = await mountAndLoadModel();

    await send('uno');
    expect(mockCompletionCalls[0].messages).toEqual([
      {role: 'system', content: DEFAULT_SETTINGS.systemPrompt},
      {role: 'user', content: 'uno'},
    ]);

    await ReactTestRenderer.act(async () => {
      llm.updateSettings({systemPrompt: 'PROMPT NUEVO'});
    });
    await send('dos');

    // La cabeza cambia; el turno anterior y su respuesta siguen ahí, en orden.
    expect(mockCompletionCalls[1].messages).toEqual([
      {role: 'system', content: 'PROMPT NUEVO'},
      {role: 'user', content: 'uno'},
      {role: 'assistant', content: 'ok'},
      {role: 'user', content: 'dos'},
    ]);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('no acumula un segundo system al cambiarlo dos veces', async () => {
    const tree = await mountAndLoadModel();

    await ReactTestRenderer.act(async () => {
      llm.updateSettings({systemPrompt: 'PRIMERO'});
    });
    await ReactTestRenderer.act(async () => {
      llm.updateSettings({systemPrompt: 'SEGUNDO'});
    });
    await send('hola');

    const roles = mockCompletionCalls[0].messages.map(m => m.role);
    expect(roles.filter(r => r === 'system')).toHaveLength(1);
    expect(roles[0]).toBe('system');
    expect(mockCompletionCalls[0].messages[0].content).toBe('SEGUNDO');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('cambiar la temperatura no toca el prompt ni el historial', async () => {
    const tree = await mountAndLoadModel();

    await send('uno');
    await ReactTestRenderer.act(async () => {
      llm.updateSettings({temperature: 1.3});
    });
    await send('dos');

    expect(mockCompletionCalls[1].messages[0]).toEqual({
      role: 'system',
      content: DEFAULT_SETTINGS.systemPrompt,
    });
    expect(mockCompletionCalls[1].messages).toHaveLength(4);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('temperatura', () => {
  it('viaja en la completion, no se queda en la pantalla', async () => {
    const tree = await mountAndLoadModel();

    await send('uno');
    expect(mockCompletionCalls[0].temperature).toBe(
      DEFAULT_SETTINGS.temperature,
    );

    await ReactTestRenderer.act(async () => {
      llm.updateSettings({temperature: 1.3});
    });
    await send('dos');
    expect(mockCompletionCalls[1].temperature).toBe(1.3);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('la guardada manda desde la primera generación tras reiniciar', async () => {
    saveSettings({...DEFAULT_SETTINGS, temperature: 0.2});

    const tree = await mountAndLoadModel();
    await send('hola');

    expect(mockCompletionCalls[0].temperature).toBe(0.2);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('ventana de contexto', () => {
  it('sin valor guardado el n_ctx lo sigue decidiendo la RAM', async () => {
    // El mock de device-info devuelve -1: nivel de memoria baja.
    const tree = await mountAndLoadModel();

    expect(llm.lowMemory).toBe(true);
    expect(initParams()[0].n_ctx).toBe(2048);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el valor guardado manda sobre el automático', async () => {
    saveSettings({...DEFAULT_SETTINGS, contextTokens: 16384});

    const tree = await mountAndLoadModel();

    expect(initParams()[0].n_ctx).toBe(16384);
    // El denominador de la ranura de contexto es ese mismo n_ctx.
    expect(llm.contextUsage).toEqual({used: 0, total: 16384});

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el cambio entra en la siguiente carga, no en la que ya está', async () => {
    const tree = await mountAndLoadModel();
    expect(initParams()[0].n_ctx).toBe(2048);

    await ReactTestRenderer.act(async () => {
      llm.updateSettings({contextTokens: 8192});
    });
    // El contexto vivo sigue siendo el de la carga anterior.
    expect(llm.contextUsage?.total).toBe(2048);

    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(initParams()[1].n_ctx).toBe(8192);
    expect(llm.contextUsage?.total).toBe(8192);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('en un equipo con RAM de sobra el automático sube a 4096', async () => {
    (DeviceInfo.getTotalMemory as jest.Mock).mockResolvedValue(
      16 * 1024 * 1024 * 1024,
    );

    const tree = await mountAndLoadModel();

    expect(llm.lowMemory).toBe(false);
    expect(initParams()[0].n_ctx).toBe(4096);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});
