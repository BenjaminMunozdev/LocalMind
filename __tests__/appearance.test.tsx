/**
 * Decoraciones y fondo de la conversación: se eligen en Ajustes, se guardan,
 * reemplazan y borran su copia, se acomodan en el chat y se dibujan detrás
 * de los mensajes.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {Image} from 'react-native';
import {pick} from '@react-native-documents/picker';
import {appearanceFileName, APPEARANCE_DIR, sweepAppearance} from '../src/lib/appearance';
import {boxOf, hitTest, moveBy, pinchSize} from '../src/lib/decorGeometry';
import {
  DECOR_OPACITY,
  DECOR_SIZE,
  FIRST_DECOR_SPOT,
  MAX_DECORATIONS,
  WALLPAPER_VEIL,
  clampFraction,
  loadAppearance,
  resetAll,
  saveAppearance,
  type Decoration,
} from '../src/lib/storage';
import {getStore, KEYS} from '../src/lib/storage/kv';
import {AppearanceProvider, useAppearance} from '../src/hooks/useAppearance';
import {ThemeProvider} from '../src/components/ThemeProvider';
import DecorLayer from '../src/components/DecorLayer';

const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;
const P = (name: string) => `${APPEARANCE_DIR}/${name}`;
const deco = (over: Partial<Decoration> = {}): Decoration => ({
  id: 'd1',
  path: P('decor-1.png'),
  x: 0.5,
  y: 0.5,
  size: 0.4,
  opacity: 0.4,
  ...over,
});

beforeEach(() => {
  resetAll();
  jest.clearAllMocks();
});

describe('almacén', () => {
  it('sin nada guardado no hay imágenes', () => {
    expect(loadAppearance()).toEqual({decor: [], wallpaper: null});
  });

  it('guarda y vuelve a leer, recortando a sus rangos', () => {
    saveAppearance({
      decor: [deco({opacity: 0.42, x: 1.5, size: 5})],
      wallpaper: {path: P('wallpaper-1.jpg'), veil: 3},
    });
    expect(loadAppearance()).toEqual({
      decor: [deco({opacity: 0.4, x: 1, size: DECOR_SIZE.max})],
      wallpaper: {path: P('wallpaper-1.jpg'), veil: WALLPAPER_VEIL.max},
    });
  });

  it('la decoración única de la versión anterior pasa a la lista, donde estaba', () => {
    getStore()!.set(
      KEYS.settingsAppearance,
      JSON.stringify({decor: {path: P('decor-1.png'), opacity: 0.6}, wallpaper: null}),
    );
    expect(loadAppearance().decor).toEqual([
      {
        id: 'd0',
        path: P('decor-1.png'),
        ...FIRST_DECOR_SPOT,
        size: DECOR_SIZE.default,
        opacity: 0.6,
      },
    ]);
  });

  it('no lee más de ocho, y lo basura cae a lo de fábrica', () => {
    const many = Array.from({length: 11}, (_, i) => deco({id: `d${i}`}));
    getStore()!.set(KEYS.settingsAppearance, JSON.stringify({decor: many}));
    expect(loadAppearance().decor).toHaveLength(MAX_DECORATIONS);
    getStore()!.set(KEYS.settingsAppearance, '{"decor":[{"path":3}],"wallpaper":"x"}');
    expect(loadAppearance()).toEqual({decor: [], wallpaper: null});
    getStore()!.set(KEYS.settingsAppearance, 'no es json');
    expect(loadAppearance()).toEqual({decor: [], wallpaper: null});
    expect(clampFraction('mucho', DECOR_OPACITY)).toBe(DECOR_OPACITY.default);
  });
});

describe('archivos', () => {
  it('la copia lleva el tipo y la extensión del original', () => {
    expect(appearanceFileName('decor', 'kanji.WEBP', 5)).toBe('decor-5.webp');
    expect(appearanceFileName('wallpaper', null, 5)).toBe('wallpaper-5.jpg');
  });

  it('al arrancar se borran las copias que no están elegidas', async () => {
    fs.ls.mockResolvedValueOnce(['decor-1.png', 'decor-2.png', 'wallpaper-3.jpg']);
    await sweepAppearance(new Set([P('decor-2.png'), P('wallpaper-3.jpg')]));
    expect(fs.unlink.mock.calls).toEqual([[P('decor-1.png')]]);
  });
});

describe('geometría', () => {
  const area = {w: 400, h: 800};

  it('la caja es cuadrada, de lado relativo al ancho, centrada en su punto', () => {
    expect(boxOf(deco({x: 0.5, y: 0.5, size: 0.5}), area)).toEqual({left: 100, top: 300, side: 200});
  });

  it('el toque elige la de más arriba', () => {
    const list = [deco({id: 'a'}), deco({id: 'b', x: 0.55})];
    expect(hitTest(list, area, 200, 400)).toBe('b');
    expect(hitTest(list, area, 125, 400)).toBe('a');
    expect(hitTest(list, area, 10, 10)).toBeNull();
  });

  it('mover no saca el centro del área, y pellizcar respeta el rango', () => {
    expect(moveBy(deco(), 40, -80, area)).toMatchObject({x: 0.6, y: 0.4});
    expect(moveBy(deco(), 9999, 9999, area)).toMatchObject({x: 1, y: 1});
    expect(pinchSize(0.4, 100, 150)).toBeCloseTo(0.6);
    expect(pinchSize(0.4, 100, 1)).toBe(DECOR_SIZE.min);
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
    await ReactTestRenderer.act(() => api.addDecoration());
    await ReactTestRenderer.act(() => api.chooseWallpaper());
    expect((pick as jest.Mock).mock.calls.map(c => c[0].type)).toEqual([
      ['image/png', 'image/webp'],
      ['image/*'],
    ]);
    // La primera va donde iba la única de antes.
    expect(api.appearance.decor[0]).toMatchObject({...FIRST_DECOR_SPOT, opacity: DECOR_OPACITY.default});
    expect(api.appearance.wallpaper?.veil).toBe(WALLPAPER_VEIL.default);
    expect(loadAppearance()).toEqual(api.appearance);
  });

  it('hasta ocho decoraciones, cada una con su opacidad; quitar borra su copia', async () => {
    let n = 0;
    (pick as jest.Mock).mockImplementation(async () => [{uri: 'content://x', name: 'a.png'}]);
    const now = jest.spyOn(Date, 'now').mockImplementation(() => ++n);
    await mount();
    for (let i = 0; i < MAX_DECORATIONS + 2; i++) {
      await ReactTestRenderer.act(() => api.addDecoration());
    }
    expect(api.appearance.decor).toHaveLength(MAX_DECORATIONS);
    // Con ocho ya no se abre el selector.
    expect(pick).toHaveBeenCalledTimes(MAX_DECORATIONS);
    expect(new Set(api.appearance.decor.map(d => d.id)).size).toBe(MAX_DECORATIONS);

    const [first, second] = api.appearance.decor;
    await ReactTestRenderer.act(async () => api.setDecorOpacity(second.id, 0.9));
    expect(api.appearance.decor[1].opacity).toBe(0.9);
    expect(api.appearance.decor[0].opacity).toBe(DECOR_OPACITY.default);

    await ReactTestRenderer.act(async () => api.removeDecoration(first.id));
    expect(fs.unlink).toHaveBeenCalledWith(first.path);
    expect(api.appearance.decor).toHaveLength(MAX_DECORATIONS - 1);
    expect(loadAppearance().decor.map(d => d.id)).toEqual(api.appearance.decor.map(d => d.id));
    now.mockRestore();
  });

  it('cambiar el fondo borra la copia anterior y conserva el velo', async () => {
    const now = jest.spyOn(Date, 'now');
    (pick as jest.Mock).mockResolvedValue([{uri: 'content://x', name: 'a.jpg'}]);
    await mount();
    now.mockReturnValue(1);
    await ReactTestRenderer.act(() => api.chooseWallpaper());
    await ReactTestRenderer.act(async () => api.setVeil(0.5));
    now.mockReturnValue(2);
    await ReactTestRenderer.act(() => api.chooseWallpaper());
    expect(fs.unlink).toHaveBeenCalledWith(P('wallpaper-1.jpg'));
    expect(api.appearance.wallpaper).toEqual({path: P('wallpaper-2.jpg'), veil: 0.5});
    now.mockRestore();
  });

  it('cancelar el selector no cambia nada', async () => {
    (pick as jest.Mock).mockRejectedValue(new Error('cancelado'));
    await mount();
    await ReactTestRenderer.act(() => api.addDecoration());
    expect(api.appearance.decor).toEqual([]);
    expect(fs.cp).not.toHaveBeenCalled();
  });
});

describe('acomodar en el chat', () => {
  let api!: ReturnType<typeof useAppearance>;
  function Harness({onClose}: {onClose: () => void}) {
    api = useAppearance();
    return <DecorLayer decor={api.appearance.decor} arranging onClose={onClose} />;
  }

  /**
   * Un evento de toque con los dedos dados, en coordenadas del área. La hora
   * avanza en cada uno: PanResponder ignora un movimiento con la misma hora
   * que el anterior.
   */
  let clock = 1;
  const touch = (...points: [number, number][]) => ({
    nativeEvent: {
      locationX: points[0][0],
      locationY: points[0][1],
      pageX: points[0][0],
      pageY: points[0][1],
      touches: points.map(([x, y], i) => ({pageX: x, pageY: y, locationX: x, locationY: y, identifier: i})),
      changedTouches: [],
      identifier: 0,
      timestamp: ++clock,
    },
    touchHistory: {
      numberActiveTouches: points.length,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: clock,
      // PanResponder calcula su estado con el banco de toques.
      touchBank: points.map(([x, y]) => ({
        touchActive: true,
        startPageX: x,
        startPageY: y,
        startTimeStamp: 0,
        currentPageX: x,
        currentPageY: y,
        currentTimeStamp: 0,
        previousPageX: x,
        previousPageY: y,
        previousTimeStamp: 0,
      })),
    },
  });

  async function mount(onClose = jest.fn()) {
    saveAppearance({
      decor: [deco({id: 'a', x: 0.25, y: 0.25, size: 0.25}), deco({id: 'b', x: 0.75, y: 0.75})],
      wallpaper: null,
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <ThemeProvider>
          <AppearanceProvider>
            <Harness onClose={onClose} />
          </AppearanceProvider>
        </ThemeProvider>,
      );
    });
    const layer = tree.root.find(n => n.props.testID === 'decor-arrange' && n.props.onLayout);
    await ReactTestRenderer.act(async () =>
      layer.props.onLayout({nativeEvent: {layout: {width: 400, height: 800}}}),
    );
    return {tree, layer: () => tree.root.find(n => n.props.testID === 'decor-arrange' && n.props.onResponderGrant)};
  }

  it('un dedo arrastra la que toca, dos dedos la agrandan, y «listo» lo guarda', async () => {
    const onClose = jest.fn();
    const {tree, layer} = await mount(onClose);
    const h = () => layer().props;
    // Arrastrar la «a» (centro en 100, 200) 100 px a la derecha.
    await ReactTestRenderer.act(async () => {
      h().onResponderGrant(touch([100, 200]));
      h().onResponderMove(touch([150, 200]));
      h().onResponderMove(touch([200, 200]));
      h().onResponderRelease(touch([200, 200]));
    });
    // Pellizco en cualquier parte: abre los dedos de 100 a 200 px.
    await ReactTestRenderer.act(async () => {
      h().onResponderGrant(touch([10, 700]));
      h().onResponderMove(touch([10, 700], [110, 700]));
      h().onResponderMove(touch([10, 700], [210, 700]));
      h().onResponderRelease(touch([10, 700]));
    });
    // Nada se guarda hasta «listo».
    expect(api.appearance.decor[0]).toMatchObject({x: 0.25, size: 0.25});
    await ReactTestRenderer.act(async () =>
      tree.root.find(n => n.props.testID === 'arrange-done' && n.props.onPress).props.onPress(),
    );
    expect(api.appearance.decor[0]).toMatchObject({x: 0.5, y: 0.25, size: 0.5});
    expect(api.appearance.decor[1]).toMatchObject({x: 0.75, y: 0.75, size: 0.4});
    expect(loadAppearance().decor[0]).toMatchObject({x: 0.5, size: 0.5});
    expect(onClose).toHaveBeenCalled();
  });

  it('«cancelar» deja todo como estaba', async () => {
    const onClose = jest.fn();
    const {tree, layer} = await mount(onClose);
    await ReactTestRenderer.act(async () => {
      layer().props.onResponderGrant(touch([300, 600]));
      layer().props.onResponderMove(touch([100, 100]));
      layer().props.onResponderMove(touch([50, 50]));
    });
    await ReactTestRenderer.act(async () =>
      tree.root.find(n => n.props.testID === 'arrange-cancel' && n.props.onPress).props.onPress(),
    );
    expect(api.appearance.decor[1]).toMatchObject({x: 0.75, y: 0.75});
    expect(onClose).toHaveBeenCalled();
  });
});

describe('en pantalla', () => {
  const App = require('../App').default;

  it('la conversación dibuja el fondo con su velo y cada decoración con su opacidad', async () => {
    saveAppearance({
      decor: [deco({id: 'a', opacity: 0.4}), deco({id: 'b', path: P('decor-2.webp'), opacity: 0.9})],
      wallpaper: {path: P('wallpaper-1.jpg'), veil: 0.7},
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    const wallpaper = tree.root.findAllByType(Image).find(i => i.props.testID === 'wallpaper')!;
    expect(wallpaper.props.source).toEqual({uri: `file://${P('wallpaper-1.jpg')}`});
    const veil = wallpaper.parent!.children[1] as ReactTestRenderer.ReactTestInstance;
    expect(veil.props.style).toContainEqual({opacity: 0.7});
    expect(wallpaper.parent!.props.pointerEvents).toBe('none');

    // Las decoraciones esperan a medir el área, y no atrapan toques.
    const layer = tree.root.find(n => n.props.testID === 'decor-layer' && n.props.onLayout);
    expect(layer.props.pointerEvents).toBe('none');
    await ReactTestRenderer.act(async () =>
      layer.props.onLayout({nativeEvent: {layout: {width: 400, height: 800}}}),
    );
    const decor = tree.root
      .findAllByType(Image)
      .filter(i => String(i.props.source?.uri).includes('decor-'));
    expect(decor.map(i => i.props.style[1])).toEqual([{opacity: 0.4}, {opacity: 0.9}]);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin imágenes no hay capas', async () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    expect(tree.root.findAll(n => n.props.testID === 'wallpaper')).toHaveLength(0);
    expect(tree.root.findAll(n => n.props.testID === 'decor-layer')).toHaveLength(0);
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
