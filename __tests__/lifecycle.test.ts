/**
 * El ciclo de vida sin React: qué hace el arranque con el último modelo y
 * qué pasa al salir y volver de segundo plano.
 */

import {NativeModules} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {backgroundAction, planBoot} from '../src/lib/lifecycle';
import * as storage from '../src/lib/storage';

const fs = ReactNativeBlobUtil.fs as unknown as {
  exists: jest.Mock;
  stat: jest.Mock;
};
const GGUF = {kind: 'local' as const, path: '/m/qwen.gguf', name: 'qwen', sizeBytes: 1000};
const OPTS = {contextTokens: null, lowMemory: false};
const never = () => false;

beforeEach(() => {
  jest.clearAllMocks();
  storage.resetAll();
  fs.exists.mockResolvedValue(true);
  fs.stat.mockResolvedValue({size: 1000});
  (NativeModules.LocalMindMemory.lastExit as jest.Mock).mockResolvedValue(null);
});

describe('arranque', () => {
  it('sin modelo guardado, o con un remoto, no hay nada que levantar', async () => {
    expect(await planBoot(null, OPTS, never)).toEqual({kind: 'none'});
    const remote = {kind: 'remote' as const, providerId: 'p', model: 'm'};
    expect(await planBoot(remote as any, OPTS, never)).toEqual({kind: 'none'});
  });

  it('recarga el último modelo si sigue en disco', async () => {
    expect(await planBoot(GGUF, OPTS, never)).toEqual({
      kind: 'load',
      path: GGUF.path,
      name: 'qwen',
    });
  });

  it('si el archivo ya no está, arranca limpio', async () => {
    fs.exists.mockResolvedValue(false);
    expect(await planBoot(GGUF, OPTS, never)).toEqual({kind: 'missing'});
  });

  it('si la carga ya cerró la app, no lo vuelve a intentar solo', async () => {
    storage.beginModelLoad(GGUF.path);
    storage.beginModelLoad(GGUF.path);
    expect((await planBoot(GGUF, OPTS, never)).kind).toBe('crashed');
  });

  it('si Android mató la app por memoria, espera al usuario', async () => {
    jest.spyOn(console, 'info').mockImplementation(() => {});
    (NativeModules.LocalMindMemory.lastExit as jest.Mock).mockResolvedValue({
      reason: 3,
      status: 0,
      importance: 125,
      timestamp: 0,
    });
    expect(await planBoot(GGUF, OPTS, never)).toEqual({
      kind: 'memoryExit',
      path: GGUF.path,
      name: 'qwen',
      sizeBytes: 1000,
    });
  });

  it('un arranque cancelado se detiene antes de tocar el disco', async () => {
    expect(await planBoot(GGUF, OPTS, () => true)).toEqual({kind: 'none'});
    expect(fs.exists).not.toHaveBeenCalled();
  });
});

describe('segundo plano', () => {
  const base = {pendingReload: false, keepAlive: false, localLoaded: true};

  it('sin el servicio, al salir se suelta el modelo local', () => {
    expect(backgroundAction(false, base)).toBe('release');
  });

  it('con el servicio, o sin modelo local, no se toca nada', () => {
    expect(backgroundAction(false, {...base, keepAlive: true})).toBe('none');
    expect(backgroundAction(false, {...base, localLoaded: false})).toBe('none');
  });

  it('al volver se recarga lo que se soltó', () => {
    expect(backgroundAction(true, {...base, pendingReload: true})).toBe('reload');
    expect(backgroundAction(true, base)).toBe('none');
  });
});
