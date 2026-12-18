import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, Easing, StyleSheet, View} from 'react-native';
import {layout} from '../theme';

/**
 * El robot de LocalMind: el botón del menú, dibujado con Views porque el
 * proyecto no tiene librería de SVG.
 *
 * Va en una grilla de 16 unidades: un marco de 1 unidad de grosor de (2,2) a
 * (14,14) y dos ojos de 1×1 en x=4 y x=11, ambos en y=11.
 *
 * En reposo, cada 7 s, mira a la izquierda y a la derecha (los ojos ±0.5
 * unidad, la cabeza los sigue con algo de retraso, ±0.6) y al final
 * pestañea. Todo va por el hilo nativo (useNativeDriver): la animación no
 * pasa por React y no vuelve a dibujar nada de la pantalla. Si el sistema
 * pide reducir el movimiento, se queda quieto.
 */

/** Hoy solo existe el reposo; los demás estados (pensando, escribiendo…) vendrán. */
export type RobotState = 'reposo';

const SIZE = layout.robot.size;
const U = SIZE / layout.robot.grid;
const CYCLE_MS = 7000;

/** Cada animación, como en el diseño: fracciones del ciclo → valor. */
const LOOK = {
  inputRange: [0, 0.1, 0.14, 0.3, 0.35, 0.51, 0.56, 1],
  outputRange: [0, 0, -0.5, -0.5, 0.5, 0.5, 0, 0].map(v => v * U),
};
const HEAD = {
  inputRange: [0, 0.12, 0.17, 0.31, 0.37, 0.52, 0.58, 1],
  outputRange: [0, 0, -0.6, -0.6, 0.6, 0.6, 0, 0].map(v => v * U),
};
const BLINK = {
  inputRange: [0, 0.7, 0.72, 0.74, 1],
  outputRange: [1, 1, 0.1, 1, 1],
};

export default function Robot({
  tint,
  estado = 'reposo',
}: {
  tint: string;
  estado?: RobotState;
}) {
  const reduceMotion = useReduceMotion();
  const clock = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    // Hasta saber si el sistema pide reducir el movimiento, quieto.
    if (reduceMotion !== false || estado !== 'reposo') {
      clock.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(clock, {
        toValue: 1,
        duration: CYCLE_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [clock, reduceMotion, estado]);

  const head = {transform: [{translateX: clock.interpolate(HEAD)}]};
  const look = {transform: [{translateX: clock.interpolate(LOOK)}]};
  const blink = {transform: [{scaleY: clock.interpolate(BLINK)}]};

  return (
    <View style={s.canvas} pointerEvents="none" accessible={false}>
      <Animated.View style={[s.fill, head]}>
        <View style={[s.frame, {borderColor: tint}]} />
        <Animated.View style={[s.fill, look]}>
          <Animated.View style={[s.eye, s.eyeLeft, {backgroundColor: tint}, blink]} />
          <Animated.View style={[s.eye, s.eyeRight, {backgroundColor: tint}, blink]} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

/**
 * Si el sistema pide reducir el movimiento, y sus cambios mientras tanto.
 * null mientras no se sabe.
 */
function useReduceMotion(): boolean | null {
  const [reduce, setReduce] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(on => {
        if (alive) {
          setReduce(on);
        }
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

const s = StyleSheet.create({
  canvas: {width: SIZE, height: SIZE},
  fill: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
  frame: {
    position: 'absolute',
    left: 2 * U,
    top: 2 * U,
    width: 12 * U,
    height: 12 * U,
    borderWidth: U,
  },
  eye: {position: 'absolute', top: 11 * U, width: U, height: U},
  eyeLeft: {left: 4 * U},
  eyeRight: {left: 11 * U},
});
