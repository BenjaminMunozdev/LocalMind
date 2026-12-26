import React, {useEffect, useMemo, useRef, type ReactNode} from 'react';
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
import {tr} from '../lib/i18n';

/** Lo que tarda en terminar de abrirse o cerrarse al soltar o tocar. */
const SETTLE_MS = 220;

/**
 * Historial lateral: el panel entra desde la izquierda siguiendo el dedo y
 * el chat queda atenuado detrás. Se abre deslizando a la derecha en el chat
 * (o con `open`, desde el robot) y se cierra deslizando a la izquierda,
 * tocando el chat atenuado o con atrás.
 *
 * El panel está siempre montado; cerrado, queda fuera de la pantalla, sin
 * recibir toques ni leerse. Quitarlo y volver a ponerlo descoordinaba la
 * animación nativa: al abrir con el robot, la animación arrancaba antes de
 * que el panel existiera y este aparecía fuera de la pantalla, con la app
 * creyéndolo abierto.
 */
export default function SideDrawer({
  open,
  onOpenChange,
  enabled,
  onReveal,
  panel,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * El panel empieza a asomar: con el robot o al empezar a arrastrar, antes
   * de soltar. Como está siempre montado, es cuando se pone al día.
   */
  onReveal?: () => void;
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

  const live = useRef({open, enabled, width, onOpenChange, onReveal});
  live.current = {open, enabled, width, onOpenChange, onReveal};
  /** Dónde estaba el panel al empezar el arrastre. */
  const start = useRef(0);
  /**
   * Dónde está el panel, llevado a mano: lo que fija el dedo y el destino de
   * cada animación. La animación nativa no le cuenta a JS por dónde va.
   */
  const position = useRef(-width);
  /** El arrastre en curso, para el registro. */
  const dragging = useRef<{t0: number; moves: number} | null>(null);
  /** Por qué se va a abrir o cerrar en el próximo cambio de `open`. */
  const why = useRef('botón');

  /** Lleva el panel a su sitio con el driver nativo: una animación a la vez. */
  const animateTo = useRef((toOpen: boolean) => {
    const {width: w} = live.current;
    const reason = why.current;
    why.current = 'botón';
    const from = position.current;
    const target = toOpen ? 0 : -w;
    x.stopAnimation();
    // Que la animación salga de donde se sabe que está el panel.
    x.setValue(from);
    position.current = target;
    const t0 = Date.now();
    Animated.timing(x, {
      toValue: target,
      duration: SETTLE_MS,
      useNativeDriver: true,
    }).start(({finished}) => {
      console.info(
        `[historial] ${toOpen ? 'abre' : 'cierra'} (${reason}) desde ${Math.round(
          ((from + w) / w) * 100,
        )} % · ${Date.now() - t0} ms · ${finished ? 'completa' : 'cortada'}`,
      );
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

  // Abrir o cerrar al cambiar `open`: el robot, atrás, elegir una
  // conversación, o lo que decidió `settle`.
  const firstRun = useRef(true);
  useEffect(() => {
    // Al montar cerrado ya está en su sitio: no hay nada que animar.
    if (firstRun.current) {
      firstRun.current = false;
      if (!open) {
        return;
      }
    }
    Keyboard.dismiss();
    if (open) {
      live.current.onReveal?.();
    }
    animateTo(open);
  }, [open, animateTo]);

  // Si cambia el ancho (girar la pantalla), el panel cerrado sigue fuera.
  useEffect(() => {
    if (!live.current.open) {
      x.stopAnimation();
      position.current = -width;
      x.setValue(-width);
    }
  }, [width, x]);

  const clampX = (value: number) => Math.min(0, Math.max(-live.current.width, value));
  const move = (value: number) => {
    if (dragging.current) {
      dragging.current.moves++;
    }
    position.current = clampX(value);
    x.setValue(position.current);
  };
  const grab = (from: number) => {
    x.stopAnimation();
    dragging.current = {t0: Date.now(), moves: 0};
    start.current = from;
  };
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

  /** Arrastrar a la derecha en el chat: abre. */
  const opener = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          live.current.enabled && !live.current.open && isOpenSwipe(g.dx, g.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          grab(-live.current.width);
          Keyboard.dismiss();
          live.current.onReveal?.();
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
        onPanResponderGrant: () => grab(position.current),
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
      {/* Cerrado (o cerrándose), el panel no recibe toques ni se lee. */}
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
            accessibilityLabel={tr('historial.cerrar_el_historial')}
          />
        </Animated.View>
        <Animated.View
          testID="drawer-panel"
          style={[s.panel, {width, transform: [{translateX: x}]}]}>
          {panel}
        </Animated.View>
      </View>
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
