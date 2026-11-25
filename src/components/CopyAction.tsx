import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text} from 'react-native';
import {copyText} from '../lib/clipboard';
import {color, space, type} from '../theme';

/** Cuánto se queda «copiado» en pantalla antes de volver a «copiar». */
const FEEDBACK_MS = 1500;

/**
 * Zona táctil de 44 sin alterar el ritmo vertical: la etiqueta mide su cuerpo
 * de letra y el resto lo pone el hitSlop, repartido arriba y abajo.
 */
const SLOP = (space.touch - type.label.fontSize) / 2;

/**
 * Acción de copiar, en el tono de las acciones secundarias.
 *
 * La confirmación no gasta acento —que está reservado al estado vivo— sino el
 * tono de énfasis, y se retira sola: un aviso que hay que descartar a mano
 * sobraría para algo que ya ha pasado.
 */
export default function CopyAction({
  text,
  testID,
}: {
  text: string;
  testID?: string;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  const onPress = useCallback(() => {
    if (!copyText(text)) {
      return;
    }
    setDone(true);
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setDone(false), FEEDBACK_MS);
  }, [text]);

  return (
    <Pressable testID={testID} onPress={onPress} hitSlop={SLOP}>
      <Text style={done ? s.done : s.label}>{done ? 'copiado' : 'copiar'}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  label: {...type.label, color: color.text.secondary},
  done: {...type.label, color: color.text.primary},
});
