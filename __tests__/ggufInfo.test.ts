/**
 * @format
 */

const mockInfo = jest.fn();
jest.mock('llama.rn', () => ({
  __esModule: true,
  loadLlamaModelInfo: (...args: unknown[]) => mockInfo(...args),
}));

import {readGgufInfo} from '../src/lib/ggufInfo';

beforeEach(() => mockInfo.mockReset());

describe('readGgufInfo', () => {
  it('lee contexto y cuantización de la cabecera', async () => {
    mockInfo.mockResolvedValue({
      'general.architecture': 'qwen2',
      'qwen2.context_length': 32768,
      'general.file_type': 15,
    });

    await expect(readGgufInfo('/m.gguf')).resolves.toEqual({
      architecture: 'qwen2',
      contextLength: 32768,
      quantization: 'Q4_K_M',
    });
  });

  it('encuentra el contexto aunque la arquitectura no case con la clave', async () => {
    mockInfo.mockResolvedValue({
      'general.architecture': 'raro',
      'llama.context_length': 4096,
    });

    const info = await readGgufInfo('/m.gguf');
    expect(info.contextLength).toBe(4096);
  });

  it('reconoce Q2_0, el formato ternario de Ternary Bonsai', async () => {
    mockInfo.mockResolvedValue({'general.file_type': 41});

    const info = await readGgufInfo('/Ternary-Bonsai-2-9B.gguf');
    expect(info.quantization).toBe('Q2_0');
  });

  it('deja la cuantización sin etiqueta si el ftype no está en la tabla', async () => {
    // 5 y 6 son valores retirados de llama.cpp.
    mockInfo.mockResolvedValue({'general.file_type': 5});

    const info = await readGgufInfo('/m.gguf');
    expect(info.quantization).toBeUndefined();
  });

  it('devuelve vacío y no lanza si el archivo es ilegible', async () => {
    mockInfo.mockRejectedValue(new Error('gguf corrupto'));

    await expect(readGgufInfo('/roto.gguf')).resolves.toEqual({});
  });

  it('tolera una respuesta que no es un objeto', async () => {
    mockInfo.mockResolvedValue(null);
    await expect(readGgufInfo('/m.gguf')).resolves.toEqual({});
  });
});
