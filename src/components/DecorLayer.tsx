import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import {useStyles} from './ThemeProvider';
import {useAppearance, type DecorPlacement} from '../hooks/useAppearance';
import {boxOf, hitTest, moveBy, pinchSize, type Area} from '../lib/decorGeometry';
import {imageUri} from '../lib/images';
import type {Decoration} from '../lib/storage';
import {hairline, layout, space, type, type Theme} from '../theme';
import {tr} from '../lib/i18n';

const A = layout.appearance;

/**
 * Las decoraciones del área de mensajes.
 *
 * Normalmente van detrás de los mensajes y no atrapan toques. Al acomodar
 * (Ajustes › «acomodar en el chat») van encima: un dedo arrastra la que toca
 * y dos dedos cambian el tamaño de la elegida, en cualquier parte del área
 * (una decoración chica no deja sitio para pellizcarla encima). Lo acomodado
 * se fija con «listo»; «cancelar» lo deja como estaba.
 */
export default function DecorLayer({
  decor,
  arranging,
  onClose,
}: {
  decor: Decoration[];
  arranging: boolean;
  onClose: () => void;
}) {
  const s = useStyles(makeStyles);
  const {placeDecorations} = useAppearance();
  const [area, setArea] = useState<Area>({w: 0, h: 0});
  const [draft, setDraft] = useState<DecorPlacement[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  // Al entrar a acomodar se parte de lo guardado.
  useEffect(() => {
    if (arranging) {
      setDraft(decor.map(({id, x, y, size}) => ({id, x, y, size})));
      setSelected(decor.length ? decor[decor.length - 1].id : null);
    }
    // Solo al entrar: mientras se acomoda, lo guardado no cambia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arranging]);

  // El gesto lee lo último sin recrear el PanResponder.
  const live = useRef({draft, area, selected});
  live.current = {draft, area, selected};
  const gesture = useRef({
    grabbed: false,
    prev: null as {x: number; y: number} | null,
    startDistance: 0,
    startSize: 0,
  });

  const responder = useMemo(() => {
    const update = (id: string, change: (d: DecorPlacement) => DecorPlacement) => {
      const next = live.current.draft.map(d => (d.id === id ? change(d) : d));
      live.current.draft = next;
      setDraft(next);
    };
    const move = (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      const g = gesture.current;
      const id = live.current.selected;
      if (!id) {
        return;
      }
      if (touches.length >= 2) {
        const distance = Math.hypot(
          touches[0].pageX - touches[1].pageX,
          touches[0].pageY - touches[1].pageY,
        );
        if (!g.startDistance) {
          g.startDistance = distance;
          g.startSize = live.current.draft.find(d => d.id === id)?.size ?? 0;
          g.prev = null;
          return;
        }
        update(id, d => ({...d, size: pinchSize(g.startSize, g.startDistance, distance)}));
        return;
      }
      // Al soltar un dedo del pellizco, el arrastre sigue desde ahí sin saltar.
      g.startDistance = 0;
      if (!g.grabbed || touches.length !== 1) {
        return;
      }
      const {pageX, pageY} = touches[0];
      const prev = g.prev;
      g.prev = {x: pageX, y: pageY};
      if (prev) {
        update(id, d => moveBy(d, pageX - prev.x, pageY - prev.y, live.current.area));
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        const {locationX, locationY, pageX, pageY} = e.nativeEvent;
        const hit = hitTest(live.current.draft, live.current.area, locationX, locationY);
        const g = gesture.current;
        g.grabbed = hit !== null;
        g.prev = {x: pageX, y: pageY};
        g.startDistance = 0;
        if (hit) {
          live.current.selected = hit;
          setSelected(hit);
        }
      },
      onPanResponderMove: move,
      onPanResponderRelease: () => {
        gesture.current.grabbed = false;
        gesture.current.prev = null;
        gesture.current.startDistance = 0;
      },
    });
  }, []);

  const shown = arranging
    ? decor.map(d => ({...d, ...draft.find(p => p.id === d.id)}))
    : decor;

  const onLayout = (e: LayoutChangeEvent) => {
    const {width, height} = e.nativeEvent.layout;
    setArea({w: width, h: height});
  };

  return (
    <View
      testID={arranging ? 'decor-arrange' : 'decor-layer'}
      style={s.fill}
      onLayout={onLayout}
      pointerEvents={arranging ? 'auto' : 'none'}
      {...(arranging ? responder.panHandlers : {})}>
      {area.w > 0
        ? shown.map(d => {
            const b = boxOf(d, area);
            return (
              <View
                key={d.id}
                testID={`decor-${d.id}`}
                pointerEvents="none"
                style={[
                  s.box,
                  {left: b.left, top: b.top, width: b.side, height: b.side},
                  arranging && selected === d.id ? s.selected : null,
                ]}>
                <Image
                  source={{uri: imageUri(d.path)}}
                  style={[s.image, {opacity: d.opacity}]}
                  resizeMode="contain"
                />
              </View>
            );
          })
        : null}
      {arranging ? (
        <View style={s.bar}>
          <Text style={s.hint}>
            {tr('apariencia.arrastra_para_mover_pellizca_con')}
          </Text>
          <View style={s.buttons}>
            <Pressable
              testID="arrange-cancel"
              onPress={onClose}
              accessibilityRole="button"
              style={({pressed}) => [s.secondary, pressed && s.pressed]}>
              <Text style={s.secondaryText}>{tr('comun.cancelar')}</Text>
            </Pressable>
            <Pressable
              testID="arrange-done"
              onPress={() => {
                placeDecorations(live.current.draft);
                onClose();
              }}
              accessibilityRole="button"
              style={({pressed}) => [s.primary, pressed && s.primaryPressed]}>
              <Text style={s.primaryText}>{tr('comun.listo')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const U = layout.settingsUi;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    fill: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0},
    box: {position: 'absolute'},
    image: {width: '100%', height: '100%'},
    selected: {
      borderWidth: hairline,
      borderStyle: 'dashed',
      borderColor: t.text.secondary,
      borderRadius: t.radii.card,
    },
    bar: {
      margin: space.screen,
      padding: A.barPad,
      gap: A.barGap,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.card,
    },
    hint: {...type.label, color: t.text.secondary},
    buttons: {flexDirection: 'row', justifyContent: 'flex-end', gap: U.pillGap},
    primary: {
      height: U.primaryHeight,
      paddingHorizontal: U.primaryPadX,
      justifyContent: 'center',
      backgroundColor: t.text.primary,
      borderRadius: t.radii.pill,
    },
    primaryPressed: {opacity: 0.8},
    primaryText: {...type.suggestion, color: t.bg.app},
    secondary: {
      height: U.primaryHeight,
      paddingHorizontal: U.primaryPadX,
      justifyContent: 'center',
      borderWidth: hairline,
      borderColor: t.border.control,
      borderRadius: t.radii.pill,
    },
    pressed: {backgroundColor: t.bg.input},
    secondaryText: {...type.suggestion, color: t.text.primary},
  });
