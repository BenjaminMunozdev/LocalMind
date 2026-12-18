import React, {useRef, useState} from 'react';
import {
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import {useStyles} from './ThemeProvider';
import {layout, type Theme} from '../theme';

/**
 * Deslizador propio, con el sistema de respuesta de toques de React Native
 * (lo mismo que envuelve PanResponder): sin dependencia nueva.
 *
 * Mientras se arrastra, la perilla sigue al dedo con su propio estado y solo
 * se avisa `onChange`; el valor se fija en `onCommit` al soltar. Así cada
 * movimiento repinta el deslizador y quien lo use decide qué más repintar.
 */
export default function Slider({
  fraction,
  onChange,
  onCommit,
  onCancel,
  onStep,
  testID,
  accessibilityLabel,
  accessibilityValueText,
}: {
  /** Posición, de 0 a 1. */
  fraction: number;
  onChange?: (fraction: number) => void;
  onCommit: (fraction: number) => void;
  onCancel?: () => void;
  /** Para el lector de pantalla: subir (+1) o bajar (−1) un paso. */
  onStep?: (direction: 1 | -1) => void;
  testID?: string;
  accessibilityLabel: string;
  accessibilityValueText: string;
}) {
  const s = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  // Borde izquierdo de la pista en coordenadas de pantalla, tomado al tocar:
  // con el dedo fuera de la pista, locationX deja de ser fiable.
  const origin = useRef(0);

  const at = (x: number) => (width > 0 ? Math.max(0, Math.min(1, x / width)) : 0);
  const move = (e: GestureResponderEvent) => {
    const f = at(e.nativeEvent.pageX - origin.current);
    setDrag(f);
    onChange?.(f);
  };

  const shown = drag ?? Math.max(0, Math.min(1, fraction));
  const K = layout.slider.knob;
  const travel = Math.max(0, width - K);

  return (
    <View
      testID={testID}
      style={s.root}
      pointerEvents="box-only"
      hitSlop={layout.slider.hitSlop}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      // Que el scroll no se lleve el gesto a mitad de camino.
      onResponderTerminationRequest={() => false}
      onResponderGrant={e => {
        origin.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
        move(e);
        // En Android, devolver true impide que la vista nativa (el scroll)
        // se quede con el toque.
        return true;
      }}
      onResponderMove={move}
      onResponderRelease={e => {
        const f = at(e.nativeEvent.pageX - origin.current);
        setDrag(null);
        onCommit(f);
      }}
      onResponderTerminate={() => {
        setDrag(null);
        onCancel?.();
      }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{text: accessibilityValueText}}
      accessibilityActions={[{name: 'increment'}, {name: 'decrement'}]}
      onAccessibilityAction={(e: AccessibilityActionEvent) =>
        onStep?.(e.nativeEvent.actionName === 'increment' ? 1 : -1)
      }>
      <View style={s.track} />
      <View style={[s.fill, {width: shown * travel + K / 2}]} />
      <View style={[s.knob, {left: shown * travel}]} />
    </View>
  );
}

const L = layout.slider;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {height: L.height, justifyContent: 'center'},
    track: {
      height: L.track,
      borderRadius: L.track / 2,
      backgroundColor: t.border.subtle,
    },
    fill: {
      position: 'absolute',
      left: 0,
      height: L.track,
      borderRadius: L.track / 2,
      backgroundColor: t.robot,
    },
    knob: {
      position: 'absolute',
      top: (L.height - L.knob) / 2,
      width: L.knob,
      height: L.knob,
      borderRadius: L.knob / 2,
      backgroundColor: t.robot,
    },
  });
