import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import CopyAction from './CopyAction';
import {useStyles} from './ThemeProvider';
import {
  hairline,
  icon,
  layout,
  space,
  type,
  type Theme,
} from '../theme';

/**
 * Lo que sobra de la zona de copiar alrededor del icono: se descuenta de la
 * sangría para que el icono, y no su zona, quede alineado con el texto.
 */
const COPY_INSET = (layout.action.hit - icon.action) / 2;

/**
 * Bloque de código: tarjeta en bg.card con borde sutil, el código en mono y
 * copiar en la esquina superior derecha. El lenguaje, si viene, va a la
 * izquierda en la misma fila.
 *
 * Sin resaltado por sintaxis: haría falta un tokenizador por lenguaje que el
 * proyecto no tiene.
 */
export default function CodeBlock({lang, code}: {lang: string; code: string}) {
  const s = useStyles(makeStyles);
  const body = code.replace(/\n$/, '');

  return (
    <View style={s.block}>
      {/* La cabecera existe siempre: sin lenguaje sigue sosteniendo copiar. */}
      <View style={s.head}>
        <Text style={s.lang} numberOfLines={1}>
          {lang}
        </Text>
        <CopyAction text={code} testID="copy-code" />
      </View>
      <Text style={s.code}>{body || ' '}</Text>
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    block: {
      marginHorizontal: space.screen,
      marginVertical: layout.code.gap,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.card,
      paddingBottom: layout.code.pad,
    },
    head: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingLeft: layout.code.pad,
      paddingRight: layout.code.pad - COPY_INSET,
      paddingTop: layout.code.pad - COPY_INSET,
    },
    lang: {...type.label, color: t.text.tertiary, flexShrink: 1},
    code: {
      ...type.mono,
      color: t.text.primary,
      paddingHorizontal: layout.code.pad,
    },
  });
