import React, {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  Animated,
  Keyboard,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {useStyles} from './ThemeProvider';
import {isCloseSwipe, isOpenSwipe, settlesOpen} from '../lib/drawerGesture';
import {hairline, layout, scrim, type Theme} from '../theme';

/** Lo que tarda en terminar de abrirse o cerrarse al soltar o tocar. */
const SETTLE_MS = 220;

/**
 * Historial lateral: el panel entra desde la izquierda siguiendo el dedo y
 * el chat queda atenuado detrás. Se abre deslizando a la derecha en el chat
 * (o con `open`, desde el robot) y se cierra deslizando a la izquierda,
 * tocando el chat atenuado o con atrás.
 *
 * El panel solo se monta mientras se ve: el historial lee la lista al
 * abrirse y no repinta nada con el panel cerrado.
 */
export default function SideDrawer({
  open,
  onOpenChange,
  enabled,
  panel,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sin él no se abre arrastrando (otra pantalla, o acomodando). */
  enabled: boolean;
  panel: ReactNode;
  children: ReactNode;
}) {
  const s = useStyles(makeStyles);
  const {width: screenWidth} = useWindowDimensions();
  const width = Math.min(screenWidth * layout.drawer.widthFraction, layout.drawer.maxWidth);
  // Posición del panel: -width cerrado, 0 abierto.
  const x = useRef(new Animated.Value(-width)).current;
  const [mounted, setMounted] = useState(open);

  const live = useRef({open, enabled, width, onOpenChange});
  live.current = {open, enabled, width, onOpenChange};
  /** Dónde estaba el panel al empezar el arrastre. */
  const start = useRef(0);
  /**
   * Dónde está el panel, llevado a mano: lo que fija el dedo y el destino de
   * cada animación. Un oyente del valor no sirve con el driver nativo: deja
   * de recibir en cuanto el panel se desmonta, y el gesto siguiente creía
   * que el panel seguía cerrado.
   */
  const position = useRef(-width);
  /** La animación en curso, para el registro. */
  const run = useRef<{t0: number} | null>(null);
  /** El arrastre en curso, para el registro. */
  const dragging = useRef<{t0: number; moves: number} | null>(null);
  /** Por qué se va a abrir o cerrar en el próximo cambio de `open`. */
  const why = useRef('botón');
  /** Cuándo se pidió montar el panel, para medir lo que tarda. */
  const mountAsked = useRef(0);
  const mount = useRef(() => {
    mountAsked.current = Date.now();
    setMounted(true);
  }).current;
  useEffect(() => {
    if (mounted && mountAsked.current) {
      console.info(`[historial] panel montado en ${Date.now() - mountAsked.current} ms`);
      mountAsked.current = 0;
    }
  }, [mounted]);

  /**
   * Lleva el panel a su sitio, con el driver nativo: desde JS, cada cuadro
   * vuelve a confirmar el árbol de la pantalla y con el chat detrás se
   * traba. Una sola animación a la vez (ver `settle`).
   */
  const animateTo = useRef((toOpen: boolean) => {
    const {width: w} = live.current;
    const reason = why.current;
    why.current = 'botón';
    x.stopAnimation();
    const from = position.current;
    const target = toOpen ? 0 : -w;
    // Si la cortan a medias, lo más cercano que se sabe es su destino.
    position.current = target;
    run.current = {t0: Date.now()};
    Animated.timing(x, {
      toValue: target,
      duration: SETTLE_MS,
      useNativeDriver: true,
    }).start(({finished}) => {
      const r = run.current;
      run.current = null;
      if (r) {
        console.info(
          `[historial] ${toOpen ? 'abre' : 'cierra'} (${reason}) desde ${Math.round(
            ((from + w) / w) * 100,
          )} % · ${Date.now() - r.t0} ms · ${finished ? 'completa' : 'cortada'}`,
        );
      }
      if (finished && !toOpen) {
        setMounted(false);
      }
    });
  }).current;

  /**
   * Abrir o cerrar desde dentro (gesto, toque en el chat atenuado). Si cambia
   * el estado, lo anima el efecto de `open`: una sola animación, no dos que
   * se pisen.
   */
  const settle = useRef((toOpen: boolean, reason: string) => {
    why.current = reason;
    if (toOpen !== live.current.open) {
      live.current.onOpenChange(toOpen);
    } else {
      animateTo(toOpen);
    }
  }).current;

  // Abrir o cerrar desde fuera (el robot, atrás, elegir una conversación).
  const firstRun = useRef(true);
  useEffect(() => {
    // Al montar cerrado ya está en su sitio: no hay nada que animar.
    if (firstRun.current) {
      firstRun.current = false;
      if (!open) {
        return;
      }
    }
    if (open && !mountAsked.current) {
      mount();
    }
    Keyboard.dismiss();
    animateTo(open);
  }, [open, animateTo, mount]);

  // Si cambia el ancho (girar la pantalla), el panel cerrado sigue fuera.
  useEffect(() => {
    if (!live.current.open) {
      position.current = -width;
      x.setValue(-width);
    }
  }, [width, x]);

  const clampX = (value: number) => Math.min(0, Math.max(-live.current.width, value));
  const release = (vx: number) => {
    const {width: w} = live.current;
    const fraction = (position.current + w) / w;
    const toOpen = settlesOpen(fraction, vx);
    const d = dragging.current;
    dragging.current = null;
    if (d) {
      console.info(
        `[historial] soltado al ${Math.round(fraction * 100)} % · vel ${vx.toFixed(2)} · ${d.moves} movimientos en ${
          Date.now() - d.t0
        } ms → ${toOpen ? 'abre' : 'cierra'}`,
      );
    }
    settle(toOpen, 'gesto');
  };
  const move = (value: number) => {
    if (dragging.current) {
      dragging.current.moves++;
    }
    position.current = clampX(value);
    x.setValue(position.current);
  };

  /** Arrastrar a la derecha en el chat: abre. */
  const opener = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          live.current.enabled && !live.current.open && isOpenSwipe(g.dx, g.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          x.stopAnimation();
          dragging.current = {t0: Date.now(), moves: 0};
          start.current = -live.current.width;
          mount();
          Keyboard.dismiss();
        },
        onPanResponderMove: (_, g) => move(start.current + g.dx),
        onPanResponderRelease: (_, g) => release(g.vx),
        onPanResponderTerminate: (_, g) => release(g.vx),
      }),
    // Lee lo último por `live`: se crea una vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** Arrastrar a la izquierda en el panel o en el chat atenuado: cierra. */
  const closer = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => live.current.open && isCloseSwipe(g.dx, g.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          x.stopAnimation();
          dragging.current = {t0: Date.now(), moves: 0};
          start.current = position.current;
        },
        onPanResponderMove: (_, g) => move(start.current + g.dx),
        onPanResponderRelease: (_, g) => release(g.vx),
        onPanResponderTerminate: (_, g) => release(g.vx),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const scrimOpacity = x.interpolate({
    inputRange: [-width, 0],
    outputRange: [0, scrim.maxOpacity],
    extrapolate: 'clamp',
  });

  return (
    <View style={s.root} {...opener.panHandlers}>
      {/* Con el historial abierto, el lector de pantalla no lee el chat. */}
      <View style={s.fill} importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}>
        {children}
      </View>
      {mounted ? (
        // Mientras se cierra ya no recibe toques ni lo lee el lector.
        <View
          style={s.layer}
          pointerEvents={open ? 'auto' : 'none'}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          {...closer.panHandlers}>
          <Animated.View style={[s.layer, s.scrim, {opacity: scrimOpacity}]}>
            <Pressable
              testID="drawer-scrim"
              style={s.fill}
              onPress={() => settle(false, 'toque')}
              accessibilityRole="button"
              accessibilityLabel="cerrar el historial"
            />
          </Animated.View>
          <Animated.View
            testID="drawer-panel"
            style={[s.panel, {width, transform: [{translateX: x}]}]}>
            {panel}
          </Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1},
    fill: {flex: 1},
    layer: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0},
    scrim: {backgroundColor: scrim.color},
    panel: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      backgroundColor: t.bg.app,
      // Nada del historial asoma por el borde con el panel cerrado.
      overflow: 'hidden',
      borderRightWidth: hairline,
      borderRightColor: t.border.subtle,
    },
  });
