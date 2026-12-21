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
  const position = useRef(-width);
  useEffect(() => {
    const id = x.addListener(({value}) => {
      position.current = value;
    });
    return () => x.removeListener(id);
  }, [x]);

  /**
   * Lleva el panel a su sitio. Sin driver nativo a propósito: el arrastre
   * mueve el valor desde JS, y así la animación arranca siempre desde donde
   * está el panel de verdad. Es un solo transform durante 220 ms.
   */
  const animateTo = useRef((toOpen: boolean) => {
    const {width: w} = live.current;
    x.stopAnimation();
    Animated.timing(x, {
      toValue: toOpen ? 0 : -w,
      duration: SETTLE_MS,
      useNativeDriver: false,
    }).start(({finished}) => {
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
  const settle = useRef((toOpen: boolean) => {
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
    if (open) {
      setMounted(true);
    }
    Keyboard.dismiss();
    animateTo(open);
  }, [open, animateTo]);

  // Si cambia el ancho (girar la pantalla), el panel cerrado sigue fuera.
  useEffect(() => {
    if (!live.current.open) {
      x.setValue(-width);
    }
  }, [width, x]);

  const clampX = (value: number) => Math.min(0, Math.max(-live.current.width, value));
  const release = (vx: number) => {
    const {width: w} = live.current;
    settle(settlesOpen((position.current + w) / w, vx));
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
          start.current = -live.current.width;
          setMounted(true);
          Keyboard.dismiss();
        },
        onPanResponderMove: (_, g) => x.setValue(clampX(start.current + g.dx)),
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
          start.current = position.current;
        },
        onPanResponderMove: (_, g) => x.setValue(clampX(start.current + g.dx)),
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
              onPress={() => settle(false)}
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
