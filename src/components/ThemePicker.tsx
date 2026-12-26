import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import ThemeBand from './ThemeBand';
import {useStyles, useThemeChoice} from './ThemeProvider';
import {
  hairline,
  layout,
  space,
  THEME_IDS,
  themes,
  type,
  type Theme,
} from '../theme';
import {tr} from '../lib/i18n';

const CARD = layout.themeCard;

/**
 * El selector de tema de Ajustes: una tarjeta por tema en una fila que se
 * desplaza. La miniatura lleva el fondo, la franja y un punto del robot del
 * tema (el punto es del robot y no del acento: el acento café no se ve sobre
 * su fondo). La elegida lleva un borde de 2 en text.primary. Tocar una la
 * aplica al instante.
 */
export default function ThemePicker() {
  const s = useStyles(makeStyles);
  const {themeId, setThemeId} = useThemeChoice();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.row}>
      {THEME_IDS.map(id => {
        const option = themes[id];
        const selected = id === themeId;
        return (
          <Pressable
            key={id}
            testID={`theme-${id}`}
            onPress={() => setThemeId(id)}
            accessibilityRole="radio"
            accessibilityState={{selected}}
            accessibilityLabel={tr('apariencia.tema', {nombre: option.name})}
            style={s.card}>
            <View
              style={[
                s.thumb,
                selected ? s.thumbSelected : s.thumbIdle,
                {backgroundColor: option.bg.app, borderRadius: option.radii.card},
              ]}>
              <View style={[s.dot, {backgroundColor: option.robot}]} />
              <ThemeBand theme={option} style={s.band} />
            </View>
            <Text style={selected ? s.nameSelected : s.name} numberOfLines={1}>
              {option.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    row: {gap: CARD.gap, paddingHorizontal: space.screen},
    card: {width: CARD.width},
    thumb: {height: CARD.thumb, overflow: 'hidden'},
    // Sin borde, la miniatura del tema activo se perdería contra su fondo.
    thumbIdle: {borderWidth: hairline, borderColor: t.border.subtle},
    thumbSelected: {borderWidth: CARD.selected, borderColor: t.text.primary},
    dot: {
      position: 'absolute',
      top: CARD.inset,
      right: CARD.inset,
      width: CARD.dot,
      height: CARD.dot,
      borderRadius: t.radii.pill,
    },
    band: {
      position: 'absolute',
      left: CARD.inset,
      right: CARD.inset,
      bottom: CARD.inset,
    },
    name: {...type.label, color: t.text.secondary, marginTop: CARD.nameTop},
    nameSelected: {...type.label, color: t.text.primary, marginTop: CARD.nameTop},
  });
