/**
 * Historial lateral: deslizar a la derecha en el chat lo abre; a la
 * izquierda, tocar el chat atenuado o atrás lo cierran.
 *
 * @format
 */

import React, {useState} from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Animated, Text} from 'react-native';
import {ThemeProvider} from '../src/components/ThemeProvider';
import SideDrawer from '../src/components/SideDrawer';
import {isCloseSwipe, isOpenSwipe, settlesOpen} from '../src/lib/drawerGesture';

describe('cuándo cuenta el gesto', () => {
  it('abre solo un arrastre claramente horizontal hacia la derecha', () => {
    expect(isOpenSwipe(40, 5)).toBe(true);
    expect(isOpenSwipe(8, 0)).toBe(false); // aún no se decide
    expect(isOpenSwipe(40, 35)).toBe(false); // diagonal: es desplazar el chat
    expect(isOpenSwipe(-40, 0)).toBe(false);
  });

  it('cierra hacia la izquierda, con la misma exigencia', () => {
    expect(isCloseSwipe(-40, 5)).toBe(true);
    expect(isCloseSwipe(-40, 35)).toBe(false);
    expect(isCloseSwipe(40, 0)).toBe(false);
  });

  it('al soltar manda el lanzamiento; sin él, si pasó de la mitad', () => {
    expect(settlesOpen(0.2, 0.8)).toBe(true);
    expect(settlesOpen(0.9, -0.8)).toBe(false);
    expect(settlesOpen(0.6, 0)).toBe(true);
    expect(settlesOpen(0.4, 0)).toBe(false);
  });
});

describe('el panel', () => {
  /** Hora de los toques: avanza en cada movimiento, como en el teléfono. */
  let clock = 0;
  let last: [number, number] = [0, 0];

  /** Un toque que se movió de `last` a `to` en `ms` milisegundos. */
  const touch = (to: [number, number], ms: number) => {
    clock += ms;
    const [px, py] = last;
    last = to;
    return {
      nativeEvent: {touches: [{pageX: to[0], pageY: to[1]}], changedTouches: [], timestamp: clock},
      touchHistory: {
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: clock,
        touchBank: [
          {
            touchActive: true,
            startPageX: px,
            startPageY: py,
            startTimeStamp: 0,
            currentPageX: to[0],
            currentPageY: to[1],
            currentTimeStamp: clock,
            previousPageX: px,
            previousPageY: py,
            previousTimeStamp: clock - ms,
          },
        ],
      },
    };
  };

  /**
   * Arrastra por los puntos dados, cada paso en `ms`, como lo reparte el
   * sistema de respuesta: primero pregunta si lo quiere y luego lo mueve.
   * Devuelve si el gesto se lo quedó.
   */
  function drag(handlers: any, points: [number, number][], ms: number): boolean {
    last = points[0];
    clock += 1000;
    const start = touch(points[0], 0);
    handlers.onStartShouldSetResponderCapture(start);
    let granted = false;
    for (const p of points.slice(1)) {
      const e = touch(p, ms);
      if (!granted) {
        handlers.onMoveShouldSetResponderCapture(e);
        if (handlers.onMoveShouldSetResponder(e)) {
          handlers.onResponderGrant(e);
          granted = true;
        }
      } else {
        handlers.onResponderMove(e);
      }
    }
    if (granted) {
      handlers.onResponderRelease(touch(points[points.length - 1], ms));
    }
    return granted;
  }

  async function mount(enabled = true) {
    const changes: boolean[] = [];
    const reveals: number[] = [];
    let setOpen!: (open: boolean) => void;
    function Harness() {
      const [open, set] = useState(false);
      setOpen = set;
      return (
        <SideDrawer
          open={open}
          enabled={enabled}
          onOpenChange={o => {
            changes.push(o);
            set(o);
          }}
          onReveal={() => reveals.push(Date.now())}
          panel={<Text>lista de conversaciones</Text>}>
          <Text>el chat</Text>
        </SideDrawer>
      );
    }
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <ThemeProvider>
          <Harness />
        </ThemeProvider>,
      );
    });
    // Quien recibe los gestos: el contenedor del chat y la capa del panel.
    const handlers = () =>
      tree.root.findAll(n => typeof n.type === 'string' && n.props.onMoveShouldSetResponder);
    const opener = () => handlers()[0].props;
    const closer = () => handlers()[1].props;
    /** El panel recibe toques: está abierto, no solo montado fuera. */
    const panelShown = () =>
      tree.root.findAll(
        n =>
          typeof n.type === 'string' &&
          n.props.pointerEvents === 'auto' &&
          n.findAll(c => c.props.testID === 'drawer-panel').length > 0,
      ).length > 0;
    const open = (o: boolean) => ReactTestRenderer.act(async () => setOpen(o));
    const act = (f: () => unknown) =>
      ReactTestRenderer.act(async () => {
        f();
      });
    return {tree, changes, reveals, opener, closer, panelShown, open, act};
  }

  it('cerrado, el panel queda fuera: no recibe toques', async () => {
    const {panelShown, tree} = await mount();
    expect(panelShown()).toBe(false);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('deslizar a la derecha más de la mitad lo abre', async () => {
    const {opener, changes, panelShown, act, tree} = await mount();
    await act(() =>
      drag(opener(), [[50, 300], [70, 302], [200, 305], [300, 305], [301, 305]], 400),
    );
    expect(changes).toEqual([true]);
    expect(panelShown()).toBe(true);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('avisa que asoma al empezar a arrastrar y al abrirse con el robot', async () => {
    const {opener, reveals, open, act, tree} = await mount();
    let granted = false;
    await act(() => {
      // El dedo aún no se suelta: el aviso llega al tomar el gesto.
      granted = drag(opener(), [[50, 300], [70, 302]], 400);
    });
    expect(granted).toBe(true);
    expect(reveals).toHaveLength(1);

    await open(false);
    await open(true);
    expect(reveals.length).toBeGreaterThanOrEqual(2);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('un arrastre corto y lento no lo abre; uno corto pero lanzado, sí', async () => {
    const {opener, changes, act, tree} = await mount();
    await act(() => drag(opener(), [[50, 300], [70, 300], [120, 300], [121, 300]], 400));
    expect(changes).toEqual([]);
    await act(() => drag(opener(), [[50, 300], [70, 300], [120, 300]], 16));
    expect(changes).toEqual([true]);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('desplazar el chat en vertical no lo abre', async () => {
    const {opener, changes, act, tree} = await mount();
    let took = true;
    await act(() => {
      took = drag(opener(), [[100, 300], [120, 340], [140, 420]], 16);
    });
    expect(took).toBe(false);
    expect(changes).toEqual([]);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('sin permiso (otra pantalla, o acomodando) el gesto no hace nada', async () => {
    const {opener, changes, act, tree} = await mount(false);
    await act(() => drag(opener(), [[50, 300], [70, 300], [300, 300]], 16));
    expect(changes).toEqual([]);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('abierto: deslizar a la izquierda o tocar el chat atenuado lo cierran', async () => {
    const {open, closer, changes, act, tree} = await mount();
    await open(true);
    await act(() => drag(closer(), [[300, 300], [280, 300], [100, 300]], 16));
    expect(changes).toEqual([false]);

    await open(true);
    await act(() => tree.root.findByProps({testID: 'drawer-scrim'}).props.onPress());
    expect(changes).toEqual([false, false]);
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('cerrar con un toque y abrir con el robot: una animación cada vez, sin quitar el panel', async () => {
    // El driver nativo no corre en jest: se mira qué se le pide.
    const ends: ((r: {finished: boolean}) => void)[] = [];
    const timing = jest.spyOn(Animated, 'timing').mockImplementation(
      () => ({start: (cb?: any) => ends.push(cb ?? (() => {})), stop() {}, reset() {}}) as any,
    );
    const finish = () =>
      ReactTestRenderer.act(async () => ends.splice(0).forEach(end => end({finished: true})));
    try {
      const {open, tree, panelShown} = await mount();
      const panel = () => tree.root.find(n => n.props.testID === 'drawer-panel' && typeof n.type === 'string');
      await open(true);
      await finish();
      const before = panel();
      timing.mockClear();

      await ReactTestRenderer.act(async () => {
        tree.root.findByProps({testID: 'drawer-scrim'}).props.onPress();
      });
      // Antes se lanzaban dos y la segunda cortaba a la primera.
      expect(timing).toHaveBeenCalledTimes(1);
      expect(timing.mock.calls[0][1]).toMatchObject({toValue: -420, useNativeDriver: true});
      await finish();
      expect(panelShown()).toBe(false);

      // El robot: el mismo panel, que vuelve a entrar.
      timing.mockClear();
      await open(true);
      expect(timing).toHaveBeenCalledTimes(1);
      expect(timing.mock.calls[0][1]).toMatchObject({toValue: 0});
      expect(panel()).toBe(before);
      expect(panelShown()).toBe(true);
      await ReactTestRenderer.act(() => tree.unmount());
    } finally {
      timing.mockRestore();
    }
  });

  it('sabe dónde está el panel aunque la animación no avise (driver nativo)', async () => {
    // La animación nativa no le cuenta a JS por dónde va: aquí tampoco.
    const timing = jest.spyOn(Animated, 'timing').mockImplementation(
      () => ({start: (cb?: any) => cb?.({finished: true}), stop() {}, reset() {}}) as any,
    );
    try {
      const {open, closer, opener, changes, act, tree} = await mount();
      await open(true);
      // Abierto, un arrastre corto y lento a la izquierda lo deja abierto.
      await act(() => drag(closer(), [[300, 300], [280, 300], [200, 300], [199, 300]], 400));
      expect(changes).toEqual([]);
      // Uno largo, lo cierra.
      await act(() => drag(closer(), [[400, 300], [380, 300], [100, 300], [99, 300]], 400));
      expect(changes).toEqual([false]);
      // Y después de cerrado, un arrastre lento más allá de la mitad lo abre.
      await act(() =>
        drag(opener(), [[50, 300], [70, 302], [200, 305], [300, 305], [301, 305]], 400),
      );
      expect(changes).toEqual([false, true]);
      await ReactTestRenderer.act(() => tree.unmount());
    } finally {
      timing.mockRestore();
    }
  });

  it('abierto, el chat queda fuera del lector de pantalla; al cerrar, el panel', async () => {
    const {open, tree} = await mount();
    const hidden = () =>
      tree.root
        .findAll(n => typeof n.type === 'string' && n.props.importantForAccessibility === 'no-hide-descendants')
        .map(n => (n.findAll(c => c.props.testID === 'drawer-panel').length ? 'panel' : 'chat'));
    await open(true);
    expect(hidden()).toEqual(['chat']);
    await open(false);
    // Cerrado (o cerrándose) sigue montado, pero ya no cuenta.
    expect(hidden()).toEqual(['panel']);
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
