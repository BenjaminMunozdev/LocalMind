import React from 'react';
import {StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';
import {layout, type Theme} from '../theme';

/**
 * La franja decorativa de un tema: tres tramos de igual ancho, escalonados y
 * sin degradado (no hay librería de degradados). El radio va en el conjunto,
 * así que los extremos salen redondeados y las uniones rectas. Un tema sin
 * franja no dibuja nada.
 */
export default function ThemeBand({
  theme,
  style,
}: {
  theme: Theme;
  style?: StyleProp<ViewStyle>;
}) {
  if (!theme.band) {
    return null;
  }
  return (
    <View
      style={[s.band, {borderRadius: theme.radii.chip}, style]}
      pointerEvents="none"
      accessible={false}>
      {theme.band.map((tone, i) => (
        <View key={i} style={[s.step, {backgroundColor: tone}]} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  band: {
    flexDirection: 'row',
    height: layout.band.height,
    overflow: 'hidden',
  },
  step: {flex: 1},
});
