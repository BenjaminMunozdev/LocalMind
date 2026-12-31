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


/** El de fábrica tal como llega al motor: con {fecha} ya rellena. */
const SENT_PROMPT = fillPromptVars(DEFAULT_SETTINGS.systemPrompt);
/* ─── Contexto llama.rn falso ─── */

interface CompletionCall {
  messages: Array<{role: string; content: string}>;
  temperature: number;
}

const mockCompletionCalls: CompletionCall[] = [];
/** Params completos de cada llamada, para lo que no cabe en CompletionCall. */
const mockParams: any[] = [];
/** Campos del resultado que cada test quiera moldear. */
let mockResult: Record<string, unknown> = {};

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
    mockParams.push(params);
    onToken({token: 'ok'});
    return {
      text: 'ok',
      interrupted: false,
      ...mockResult,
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
  AUTO_CTX,
  AUTO_CTX_LOW,
  DEFAULT_SETTINGS,
  useLlamaModel,
  type UseLlamaModel,
} from '../src/hooks/useLlamaModel';
import {fillPromptVars} from '../src/lib/prompt';
import {pick} from '@react-native-documents/picker';
import DeviceInfo from 'react-native-device-info';
import {NativeModules} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {resetAll, saveMemorySwitches, saveSettings} from '../src/lib/storage';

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
  // Estas pruebas miden el prompt tal cual: la memoria se prueba en memory.test.
  saveMemorySwitches({enabled: false});
  mockCompletionCalls.length = 0;
  mockParams.length = 0;
  mockResult = {};
  jest.clearAllMocks();
  (pick as jest.Mock).mockResolvedValue([
    {uri: 'content://downloads/1', name: 'modelo.gguf', size: 1024},
  ]);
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
      {role: 'system', content: SENT_PROMPT},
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
      content: SENT_PROMPT,
    });
    expect(mockCompletionCalls[1].messages).toHaveLength(4);

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('generación sin tope', () => {
  it('n_predict va en -1: hasta fin de secuencia o hasta agotar la ventana', async () => {
    const tree = await mountAndLoadModel();
    await send('hola');

    expect(mockParams[0].n_predict).toBe(-1);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('reporta la ventana agotada como motivo del corte', async () => {
    mockResult = {context_full: true, stopped_eos: false};
    const tree = await mountAndLoadModel();
    await send('hola');

    expect(llm.lastStats?.stopReason).toBe('contextFull');

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un final normal no se anuncia como corte', async () => {
    mockResult = {stopped_eos: true};
    const tree = await mountAndLoadModel();
    await send('hola');

    expect(llm.lastStats?.stopReason).toBe('eos');

    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('conversación', () => {
  it('newConversation deja solo el system prompt y archiva la anterior', async () => {
    const tree = await mountAndLoadModel();
    await send('uno');
    expect(llm.hasConversation()).toBe(true);

    await ReactTestRenderer.act(async () => {
      llm.newConversation();
    });
    expect(llm.hasConversation()).toBe(false);

    // El turno siguiente arranca limpio, pero con instrucciones.
    await send('dos');
    expect(mockParams[1].messages).toEqual([
      {role: 'system', content: SENT_PROMPT},
      {role: 'user', content: 'dos'},
    ]);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('archivar y volver a abrir devuelve el contexto al modelo', async () => {
    const tree = await mountAndLoadModel();
    await send('uno');
    // Lo que hace la pantalla al cerrar el turno.
    await ReactTestRenderer.act(async () => {
      llm.persistChat([{id: 'u-1', kind: 'user', text: 'uno'}]);
    });

    const archived = llm.listConversations().sessions;
    expect(archived).toHaveLength(1);
    expect(archived[0].title).toBe('uno');
    expect(archived[0].model).toBe('modelo.gguf');
    const id = archived[0].id;

    // La conversación nueva no arrastra nada de la anterior.
    await ReactTestRenderer.act(async () => {
      llm.newConversation();
    });
    await send('dos');
    expect(mockParams[1].messages).toEqual([
      {role: 'system', content: SENT_PROMPT},
      {role: 'user', content: 'dos'},
    ]);

    // Y al volver a la archivada, sus turnos vuelven al contexto.
    await ReactTestRenderer.act(async () => {
      llm.openConversation(id);
    });
    expect(llm.currentBlocks()).toHaveLength(1);
    await send('tres');
    expect(mockParams[2].messages).toEqual([
      {role: 'system', content: SENT_PROMPT},
      {role: 'user', content: 'uno'},
      {role: 'assistant', content: 'ok'},
      {role: 'user', content: 'tres'},
    ]);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('borrar la conversación abierta deja una en blanco', async () => {
    const tree = await mountAndLoadModel();
    await send('uno');
    await ReactTestRenderer.act(async () => {
      llm.persistChat([{id: 'u-1', kind: 'user', text: 'uno'}]);
    });
    const id = llm.listConversations().sessions[0].id;

    await ReactTestRenderer.act(async () => {
      llm.deleteConversation(id);
    });

    expect(llm.listConversations().sessions).toHaveLength(0);
    expect(llm.hasConversation()).toBe(false);
    expect(llm.currentBlocks()).toHaveLength(0);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('avisa cuando la ventana deslizante empieza a descartar turnos', async () => {
    const tree = await mountAndLoadModel();

    // El mock de RAM da memoria baja: la ventana son 2 pares de mensajes.
    expect(llm.droppedTurns).toBe(0);
    await send('uno');
    await send('dos');
    await send('tres');

    expect(llm.droppedTurns).toBeGreaterThan(0);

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
    expect(initParams()[0].n_ctx).toBe(AUTO_CTX_LOW);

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
    expect(initParams()[0].n_ctx).toBe(AUTO_CTX_LOW);

    await ReactTestRenderer.act(async () => {
      llm.updateSettings({contextTokens: 8192});
    });
    // El contexto vivo sigue siendo el de la carga anterior.
    expect(llm.contextUsage?.total).toBe(AUTO_CTX_LOW);

    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(initParams()[1].n_ctx).toBe(8192);
    expect(llm.contextUsage?.total).toBe(8192);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('el repack lo decide la memoria libre del momento, no la RAM total', async () => {
    const GiB = 1024 ** 3;
    const memory = NativeModules.LocalMindMemory.read as jest.Mock;
    const stat = ReactNativeBlobUtil.fs.stat as jest.Mock;
    stat.mockResolvedValue({size: 2.6 * GiB});
    memory.mockResolvedValueOnce({availBytes: 3.8 * GiB});

    const tree = await mountAndLoadModel();
    expect(initParams()[0].no_extra_bufts).toBe(true);
    expect(initParams()[0].n_ubatch).toBe(128);

    // Más tarde, con memoria de sobra, el mismo archivo sí se reordena.
    memory.mockResolvedValueOnce({availBytes: 12 * GiB});
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(initParams()[1].no_extra_bufts).toBe(false);
    expect(initParams()[1].n_ubatch).toBe(512);

    stat.mockResolvedValue({size: 0});
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un MoE que no cabe avisa que leerá del almacenamiento, antes y después de cargar', async () => {
    const GiB = 1024 ** 3;
    const memory = NativeModules.LocalMindMemory.read as jest.Mock;
    const stat = ReactNativeBlobUtil.fs.stat as jest.Mock;
    const tensors = NativeModules.LocalMindGguf.tensorBytes as jest.Mock;
    const moe = {
      perLayerEmbd: 0, tokenEmbd: 0, output: 0, experts: 10 * GiB, expertsPerToken: GiB / 3,
    };
    stat.mockResolvedValue({size: 11.5 * GiB});
    tensors.mockResolvedValueOnce(moe);
    memory.mockResolvedValueOnce({availBytes: 3 * GiB});

    const tree = await mountAndLoadModel();
    expect(llm.memoryWarning).toMatchObject({fromStorage: true});

    const check = async (availBytes: number, path: string) => {
      tensors.mockResolvedValueOnce(moe);
      memory.mockResolvedValueOnce({availBytes, totalBytes: 7.1 * GiB});
      return llm.checkModelFit(11.5 * GiB, path);
    };
    expect(await check(3 * GiB, '/m/moe-a.gguf')).toMatchObject({
      fromStorage: true,
      fitsAfterClosing: false,
    });
    // Ni la parte densa: lo que falta es cerrar apps.
    const short = await check(1.5 * GiB, '/m/moe-b.gguf');
    expect(short!.fromStorage).toBeUndefined();
    expect(short!.fitsAfterClosing).toBe(true);

    stat.mockResolvedValue({size: 0});
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('carga igual lo que no cabe, pero lo avisa; con espacio, no avisa', async () => {
    const GiB = 1024 ** 3;
    const memory = NativeModules.LocalMindMemory.read as jest.Mock;
    const stat = ReactNativeBlobUtil.fs.stat as jest.Mock;
    stat.mockResolvedValue({size: 2.6 * GiB});
    memory.mockResolvedValueOnce({availBytes: 1.5 * GiB});

    const tree = await mountAndLoadModel();
    expect(llm.memoryWarning).toEqual({
      needBytes: expect.any(Number),
      availBytes: 1.5 * GiB,
    });
    expect(llm.memoryWarning!.needBytes).toBeGreaterThan(1.5 * GiB);

    // Antes de cargar otro: sin repack, el cargado no suelta nada seguro.
    memory.mockResolvedValueOnce({availBytes: 1.5 * GiB});
    expect((await llm.checkModelFit(2.6 * GiB))!.availBytes).toBe(1.5 * GiB);
    memory.mockResolvedValueOnce({availBytes: 8 * GiB});
    expect(await llm.checkModelFit(2.6 * GiB)).toBeNull();

    memory.mockResolvedValueOnce({availBytes: 8 * GiB});
    await ReactTestRenderer.act(async () => {
      await llm.pickAndLoadModel();
    });
    expect(llm.memoryWarning).toBeNull();

    // Cargado con repack, la copia reordenada sí vuelve al soltarlo.
    memory.mockResolvedValueOnce({availBytes: 1.5 * GiB});
    expect((await llm.checkModelFit(6 * GiB))!.availBytes).toBe(4.1 * GiB);

    stat.mockResolvedValue({size: 0});
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('en un equipo con RAM de sobra el automático sube a 8192', async () => {
    (DeviceInfo.getTotalMemory as jest.Mock).mockResolvedValue(
      16 * 1024 * 1024 * 1024,
    );

    const tree = await mountAndLoadModel();

    expect(llm.lowMemory).toBe(false);
    expect(initParams()[0].n_ctx).toBe(AUTO_CTX);

    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un teléfono de "8 GB" no es de poca RAM aunque informe menos', async () => {
    // Lo que informa el POCO F6: 7.469.044 kB.
    (DeviceInfo.getTotalMemory as jest.Mock).mockResolvedValue(7469044 * 1024);
    const tree = await mountAndLoadModel();
    expect(llm.lowMemory).toBe(false);
    expect(initParams()[0].n_ctx).toBe(AUTO_CTX);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('uno de 6 GB sí es de poca RAM', async () => {
    (DeviceInfo.getTotalMemory as jest.Mock).mockResolvedValue(5.5 * 1024 ** 3);
    const tree = await mountAndLoadModel();
    expect(llm.lowMemory).toBe(true);
    expect(initParams()[0].n_ctx).toBe(AUTO_CTX_LOW);
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
