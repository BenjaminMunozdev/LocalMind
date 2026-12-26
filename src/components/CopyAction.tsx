import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet} from 'react-native';
import {copyText} from '../lib/clipboard';
import Icon from './Icon';
import {useTheme} from './ThemeProvider';
import {
  icon,
  layout,
  space,
} from '../theme';
import {tr} from '../lib/i18n';

/** Cuánto se queda «copiado» en pantalla antes de volver a «copiar». */
const FEEDBACK_MS = 1500;

/** De los 36 de la zona dibujada a los 44 de zona táctil mínima. */
const SLOP = (space.touch - layout.action.hit) / 2;

/**
 * Botón de copiar: icono de 16 en una zona de 36.
 *
 * Al copiar, el icono pasa a una marca durante un momento y vuelve solo: un
 * aviso que hay que descartar a mano sobraría para algo que ya ha pasado. La
 * etiqueta accesible dice lo mismo que el icono.
 */
export default function CopyAction({
  text,
  testID,
}: {
  text: string;
  testID?: string;
}) {
  const theme = useTheme();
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
    <Pressable
      testID={testID}
      onPress={onPress}
      hitSlop={SLOP}
      accessibilityRole="button"
      accessibilityLabel={done ? tr('comun.copiado') : tr('comun.copiar')}
      style={s.hit}>
      <Icon
        name={done ? 'check' : 'copy'}
        size={icon.action}
        tint={done ? theme.text.primary : theme.text.tertiary}
      />
    </Pressable>
  );
}

// Sin colores: no depende del tema.
const s = StyleSheet.create({
  hit: {
    width: layout.action.hit,
    height: layout.action.hit,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
