/**
 * Cuánto de un .gguf cuenta como ocupado: sin las tablas que se leen por
 * filas. Cifras de los archivos reales medidos en el teléfono.
 */

import {NativeModules} from 'react-native';
import {modelFootprint, rowReadBytes} from '../src/lib/models/footprint';

const tensorBytes = NativeModules.LocalMindGguf.tensorBytes as jest.Mock;
const GB = 1e9;

beforeEach(() => {
  tensorBytes.mockReset();
  jest.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('qué se descuenta', () => {
  it('la tabla por capa de los modelos «E» siempre', () => {
    // gemma-4-E4B-it-Q3_K_M: salida atada a token_embd.
    expect(rowReadBytes({perLayerEmbd: 1.585 * GB, tokenEmbd: 0.288 * GB, output: 0})).toBe(
      1.585 * GB,
    );
  });

  it('la tabla de palabras solo si el modelo trae salida propia', () => {
    expect(rowReadBytes({perLayerEmbd: 0, tokenEmbd: 0.5 * GB, output: 0})).toBe(0);
    expect(rowReadBytes({perLayerEmbd: 0, tokenEmbd: 0.5 * GB, output: 0.5 * GB})).toBe(0.5 * GB);
  });
});

describe('memoria que ocupará un modelo', () => {
  it('descuenta lo que se lee por filas, y lo recuerda', async () => {
    tensorBytes.mockResolvedValue({perLayerEmbd: 1.211 * GB, tokenEmbd: 0.357 * GB, output: 0});
    const path = '/m/Nemotron-3.5-Bolt-E4B.gguf';
    expect((await modelFootprint(path, 4.218 * GB)).bytes).toBeCloseTo(3.007 * GB);
    expect((await modelFootprint(path, 4.218 * GB)).bytes).toBeCloseTo(3.007 * GB);
    expect(tensorBytes).toHaveBeenCalledTimes(1);
  });

  it('un .litertlm no se toca', async () => {
    expect((await modelFootprint('/m/gemma.litertlm', 2 * GB)).bytes).toBe(2 * GB);
    expect(tensorBytes).not.toHaveBeenCalled();
  });

  it('si la cabecera no se puede leer, cuenta el archivo entero', async () => {
    tensorBytes.mockRejectedValue(new Error('no es un .gguf'));
    expect((await modelFootprint('/m/roto.gguf', 3 * GB)).bytes).toBe(3 * GB);
  });

  it('nunca descuenta más de lo que pesa el archivo', async () => {
    tensorBytes.mockResolvedValue({perLayerEmbd: 9 * GB, tokenEmbd: 0, output: 0});
    expect((await modelFootprint('/m/raro.gguf', 1 * GB)).bytes).toBe(0);
  });

  it('en un MoE da los expertos aparte, sin descontarlos', async () => {
    // q36-q2-full.gguf, de su cabecera: 8 de 256 expertos por token.
    const experts = 10884218880;
    tensorBytes.mockResolvedValue({
      perLayerEmbd: 0, tokenEmbd: 286064640, output: 1, experts, expertsPerToken: experts / 32,
    });
    expect(await modelFootprint('/m/q36.gguf', 12348766912)).toEqual({
      bytes: 12348766912 - 286064640,
      experts: {total: experts, perToken: experts / 32},
    });
  });
});
