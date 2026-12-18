import React from 'react';
import {StyleSheet, View} from 'react-native';
import {useStyles} from './ThemeProvider';
import {layout, type Theme} from '../theme';

/**
 * Interruptor, solo el dibujo: lo que se toca es la fila entera, que lleva
 * el rol de switch y su estado. Encendido, la pista va en el color del robot
 * y la perilla en el fondo; apagado, la pista en border.control y la perilla
 * en text.tertiary.
 */
export default function Toggle({on}: {on: boolean}) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.track, on ? s.trackOn : s.trackOff]} pointerEvents="none">
      <View style={[s.knob, on ? s.knobOn : s.knobOff]} />
    </View>
  );
}

const T = layout.toggle;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    track: {
      width: T.width,
      height: T.height,
      borderRadius: T.height / 2,
      padding: T.pad,
      flexDirection: 'row',
      flexShrink: 0,
    },
    trackOn: {backgroundColor: t.robot, justifyContent: 'flex-end'},
    trackOff: {backgroundColor: t.border.control, justifyContent: 'flex-start'},
    knob: {width: T.knob, height: T.knob, borderRadius: T.knob / 2},
    knobOn: {backgroundColor: t.bg.app},
    knobOff: {backgroundColor: t.text.tertiary},
  });
