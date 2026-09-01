/**
 * @format
 */

import {
  displayNameFromFileName,
  modelFileName,
} from '../src/hooks/useLlamaModel';

describe('modelFileName', () => {
  it('separa dos .gguf homónimos de distinto tamaño', () => {
    const a = modelFileName('model.gguf', 4_123_456_789, 'content://a');
    const b = modelFileName('model.gguf', 2_000_000_000, 'content://b');

    expect(a).not.toBe(b);
    expect(a.endsWith('.gguf')).toBe(true);
    expect(b.endsWith('.gguf')).toBe(true);
  });

  it('es determinista: el mismo archivo resuelve al mismo destino', () => {
    const first = modelFileName('qwen2.5-3b.gguf', 1234, 'content://x');
    const second = modelFileName('qwen2.5-3b.gguf', 1234, 'content://y');

    // Mismo nombre y mismo tamaño = mismo archivo: se reutiliza la copia.
    expect(first).toBe(second);
  });

  it('cae al hash de la URI cuando el picker no informa del tamaño', () => {
    const a = modelFileName('model.gguf', null, 'content://downloads/1');
    const b = modelFileName('model.gguf', null, 'content://downloads/2');

    expect(a).not.toBe(b);
  });

  it('neutraliza caracteres problemáticos del nombre original', () => {
    const name = modelFileName('mi modelo/raro:v2.gguf', 99, 'content://x');

    expect(name).not.toMatch(/[^A-Za-z0-9._-]/);
    expect(name.endsWith('.gguf')).toBe(true);
  });

  it('recupera el nombre visible quitando el discriminante', () => {
    const onDisk = modelFileName('qwen2.5-3b.gguf', 4096, 'content://x');

    expect(displayNameFromFileName(onDisk)).toBe('qwen2.5-3b.gguf');
  });

  it('deja intacto un nombre que no lleva discriminante', () => {
    expect(displayNameFromFileName('suelto.gguf')).toBe('suelto.gguf');
  });
});
