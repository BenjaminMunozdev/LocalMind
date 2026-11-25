import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import CopyAction from './CopyAction';
import {color, hairline, metric, space, type} from '../theme';

/**
 * Bloque de código: franja llena de bg.card, con trazo arriba y abajo, y
 * numeración de línea en text.disabled.
 *
 * Sin resaltado por sintaxis: haría falta un tokenizador por lenguaje que el
 * proyecto no tiene. El cuerpo va entero en text.primary.
 */
export default function CodeBlock({lang, code}: {lang: string; code: string}) {
  const lines = code.replace(/\n$/, '').split('\n');
  const width = String(lines.length).length;

  return (
    <View style={s.block}>
      {/* La cabecera existe siempre: sin lenguaje sigue sosteniendo copiar. */}
      <View style={s.head}>
        <Text style={s.headText}>{lang ? lang.toUpperCase() : ''}</Text>
        <CopyAction text={code} testID="copy-code" />
      </View>
      <View>
        {lines.map((line, i) => (
          <View key={i} style={s.line}>
            <Text style={[s.number, {minWidth: width * space.unit * 2}]}>
              {i + 1}
            </Text>
            <Text style={s.code}>{line || ' '}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  block: {
    marginTop: metric.code.top,
    backgroundColor: color.bg.card,
    borderTopWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: color.border.divider,
    paddingTop: metric.code.padTop,
    paddingBottom: metric.code.padBottom,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: space.screen,
    marginBottom: metric.code.headGap,
  },
  headText: {
    ...type.label,
    color: color.text.tertiary,
  },
  line: {
    flexDirection: 'row',
    paddingHorizontal: space.screen,
  },
  number: {
    ...type.mono,
    color: color.text.disabled,
    textAlign: 'right',
    marginRight: metric.code.numberGap,
  },
  code: {
    ...type.mono,
    color: color.text.primary,
    flex: 1,
  },
});
