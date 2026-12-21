/**
 * Decoración y fondo de la conversación: se eligen en Ajustes, se guardan,
 * reemplazan y borran su copia, y se dibujan detrás de los mensajes.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {pick} from '@react-native-documents/picker';
import {
  appearanceFileName,
  APPEARANCE_DIR,
  sweepAppearance,
} from '../src/lib/appearance';
import {
  DECOR_OPACITY,
  WALLPAPER_VEIL,
  clampFraction,
  loadAppearance,
  resetAll,
  saveAppearance,
} from '../src/lib/storage';
import {getStore, KEYS} from '../src/lib/storage/kv';
import {AppearanceProvider, useAppearance} from '../src/hooks/useAppearance';

const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;

beforeEach(() => {
  resetAll();
  jest.clearAllMocks();
});

describe('almacén', () => {
  it('sin nada guardado no hay imágenes', () => {
    expect(loadAppearance()).toEqual({decor: null, wallpaper: null});
  });

  it('guarda, vuelve a leer y recorta los niveles a su rango', () => {
    saveAppearance({
      decor: {path: `${APPEARANCE_DIR}/decor-1.png`, opacity: 0.42},
      wallpaper: {path: `${APPEARANCE_DIR}/wallpaper-1.jpg`, veil: 3},
    });
    expect(loadAppearance()).toEqual({
      decor: {path: `${APPEARANCE_DIR}/decor-1.png`, opacity: 0.4},
      wallpaper: {path: `${APPEARANCE_DIR}/wallpaper-1.jpg`, veil: WALLPAPER_VEIL.max},
    });
  });

  it('un valor basura cae a lo de fábrica', () => {
    getStore()!.set(KEYS.settingsAppearance, '{"decor":{"path":3},"wallpaper":"x"}');
    expect(loadAppearance()).toEqual({decor: null, wallpaper: null});
    getStore()!.set(KEYS.settingsAppearance, 'no es json');
    expect(loadAppearance()).toEqual({decor: null, wallpaper: null});
    expect(clampFraction('mucho', DECOR_OPACITY)).toBe(DECOR_OPACITY.default);
    expect(clampFraction(0, DECOR_OPACITY)).toBe(DECOR_OPACITY.min);
  });
});

describe('archivos', () => {
  it('la copia lleva el tipo y la extensión del original', () => {
    expect(appearanceFileName('decor', 'kanji.WEBP', 5)).toBe('decor-5.webp');
    expect(appearanceFileName('wallpaper', null, 5)).toBe('wallpaper-5.jpg');
  });

  it('al arrancar se borran las copias que no están elegidas, y nada fuera de su carpeta', async () => {
    fs.ls.mockResolvedValueOnce(['decor-1.png', 'decor-2.png', 'wallpaper-3.jpg']);
    await sweepAppearance(new Set([`${APPEARANCE_DIR}/decor-2.png`, `${APPEARANCE_DIR}/wallpaper-3.jpg`]));
    expect(fs.unlink.mock.calls).toEqual([[`${APPEARANCE_DIR}/decor-1.png`]]);
  });
});

describe('elegir, cambiar y quitar', () => {
  let api!: ReturnType<typeof useAppearance>;
  function Probe() {
    api = useAppearance();
    return null;
  }

  async function mount() {
    await ReactTestRenderer.act(async () => {
      ReactTestRenderer.create(
        <AppearanceProvider>
          <Probe />
        </AppearanceProvider>,
      );
    });
  }

  it('la decoración se pide en png o webp y el fondo en cualquier imagen', async () => {
    (pick as jest.Mock).mockResolvedValue([{uri: 'content://x', name: 'kanji.png'}]);
    await mount();
    await ReactTestRenderer.act(() => api.choose('decor'));
    await ReactTestRenderer.act(() => api.choose('wallpaper'));
    expect((pick as jest.Mock).mock.calls.map(c => c[0].type)).toEqual([
      ['image/png', 'image/webp'],
      ['image/*'],
    ]);
    expect(api.appearance.decor?.opacity).toBe(DECOR_OPACITY.default);
    expect(api.appearance.wallpaper?.veil).toBe(WALLPAPER_VEIL.default);
    expect(loadAppearance()).toEqual(api.appearance);
  });

  it('cambiar borra la copia anterior y conserva el nivel; quitar la borra', async () => {
    const now = jest.spyOn(Date, 'now');
    (pick as jest.Mock).mockResolvedValue([{uri: 'content://x', name: 'a.png'}]);
    await mount();
    now.mockReturnValue(1);
    await ReactTestRenderer.act(() => api.choose('decor'));
    await ReactTestRenderer.act(async () => api.setLevel('decor', 0.8));
    now.mockReturnValue(2);
    await ReactTestRenderer.act(() => api.choose('decor'));
    expect(fs.unlink).toHaveBeenCalledWith(`${APPEARANCE_DIR}/decor-1.png`);
    expect(api.appearance.decor).toEqual({path: `${APPEARANCE_DIR}/decor-2.png`, opacity: 0.8});

    await ReactTestRenderer.act(async () => api.remove('decor'));
    expect(fs.unlink).toHaveBeenCalledWith(`${APPEARANCE_DIR}/decor-2.png`);
    expect(api.appearance.decor).toBeNull();
    expect(loadAppearance().decor).toBeNull();
    now.mockRestore();
  });

  it('cancelar el selector no cambia nada', async () => {
    (pick as jest.Mock).mockRejectedValue(new Error('cancelado'));
    await mount();
    await ReactTestRenderer.act(() => api.choose('wallpaper'));
    expect(api.appearance.wallpaper).toBeNull();
    expect(fs.cp).not.toHaveBeenCalled();
  });
});

describe('en pantalla', () => {
  const App = require('../App').default;
  const {Image} = require('react-native');

  it('la conversación dibuja el fondo con su velo y la decoración con su opacidad', async () => {
    saveAppearance({
      decor: {path: `${APPEARANCE_DIR}/decor-1.png`, opacity: 0.4},
      wallpaper: {path: `${APPEARANCE_DIR}/wallpaper-1.jpg`, veil: 0.7},
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    const images = tree.root.findAllByType(Image);
    const byId = (id: string) => images.find(i => i.props.testID === id)!;
    expect(byId('wallpaper').props.source).toEqual({uri: `file://${APPEARANCE_DIR}/wallpaper-1.jpg`});
    expect(byId('decor').props.source).toEqual({uri: `file://${APPEARANCE_DIR}/decor-1.png`});
    expect(byId('decor').props.style).toContainEqual({opacity: 0.4});
    // El velo va justo encima del fondo, con la opacidad elegida.
    const veil = byId('wallpaper').parent!.children[1] as ReactTestRenderer.ReactTestInstance;
    expect(veil.props.style).toContainEqual({opacity: 0.7});
    // Ni el fondo ni la decoración atrapan toques.
    expect(byId('wallpaper').parent!.props.pointerEvents).toBe('none');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin imágenes no hay capas', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    const ids = tree.root.findAllByType(Image).map(i => i.props.testID);
    expect(ids).not.toContain('wallpaper');
    expect(ids).not.toContain('decor');
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
