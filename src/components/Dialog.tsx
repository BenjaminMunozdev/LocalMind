import React, {useEffect, useSyncExternalStore} from 'react';
import {Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {closeDialog, currentDialog, subscribeDialog, type DialogButton} from '../lib/dialog';
import {tr} from '../lib/i18n';
import {layout, space, type, type Theme} from '../theme';
import {useStyles} from './ThemeProvider';

/**
 * El aviso abierto (ver lib/dialog). Sale en el sitio del cuadro de texto y
 * con su misma forma, como si el cuadro pasara a preguntar.
 */
export default function Dialog() {
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const dialog = useSyncExternalStore(subscribeDialog, currentDialog);
  // Sale abajo: con el teclado abierto quedaría tapado.
  useEffect(() => {
    if (dialog) {
      Keyboard.dismiss();
    }
  }, [dialog]);
  if (!dialog) {
    return null;
  }

  const cancel: DialogButton | null =
    dialog.buttons.find(b => b.style === 'cancel') ??
    (dialog.cancelable
      ? {text: dialog.buttons.length > 0 ? tr('comun.cancelar') : tr('comun.cerrar')}
      : null);
  // Lo que borra, después de las demás.
  const actions = [
    ...dialog.buttons.filter(b => !b.style),
    ...dialog.buttons.filter(b => b.style === 'destructive'),
  ];
  const dismiss = () => {
    if (cancel) {
      closeDialog(cancel);
    }
  };

  const option = (b: DialogButton, id: string, box: object, text: object) => (
    <Pressable
      key={id}
      testID={id}
      onPress={() => closeDialog(b)}
      accessibilityRole="button"
      style={({pressed}) => [s.option, box, pressed && s.pressed]}>
      <Text style={[s.optionText, text]}>{b.text}</Text>
    </Pressable>
  );

  return (
    <Modal
      transparent
      visible
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={dismiss}>
      <View
        style={[
          s.scrim,
          {paddingTop: insets.top, paddingBottom: insets.bottom + layout.composer.marginBottom},
        ]}>
        <Pressable
          testID="dialog-scrim"
          style={StyleSheet.absoluteFill}
          onPress={dismiss}
          importantForAccessibility="no"
        />
        <View style={s.box} accessibilityViewIsModal testID="dialog">
          <Text style={s.title} accessibilityRole="header">
            {dialog.title}
          </Text>
          {dialog.message ? (
            <ScrollView style={s.scroll}>
              <Text style={s.message}>{dialog.message}</Text>
            </ScrollView>
          ) : null}
          {actions.length > 1 ? (
            <View style={s.menu}>
              {actions.map((b, i) => option(b, `dialog-action-${i}`, s.row, s.rowText))}
              {cancel && option(cancel, 'dialog-cancel', s.row, s.quietText)}
            </View>
          ) : (
            <View style={s.pair}>
              {actions.length > 0 && cancel && option(cancel, 'dialog-cancel', s.quiet, s.quietText)}
              {actions.length > 0
                ? option(actions[0], 'dialog-action-0', s.main, s.mainText)
                : cancel && option(cancel, 'dialog-cancel', s.main, s.mainText)}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    scrim: {
      flex: 1,
      justifyContent: 'flex-end',
      paddingHorizontal: layout.composer.marginX,
      backgroundColor: t.scrim,
    },
    // El cuadro de texto: mismo fondo, curva y borde.
    box: {
      flexShrink: 1,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.composer,
      borderWidth: t.composerBorder,
      borderColor: t.text.primary,
      paddingTop: layout.dialog.padTop,
      paddingBottom: layout.composer.padBottom,
      paddingHorizontal: layout.composer.padLeft,
    },
    title: {...type.headerTitle, ...layout.dialog.title, color: t.text.primary},
    scroll: {flexGrow: 0, flexShrink: 1, marginTop: layout.dialog.messageTop},
    message: {...type.secondary, ...layout.dialog.message, color: t.text.secondary},
    option: {minHeight: space.touch, justifyContent: 'center'},
    optionText: {...type.headerTitle},
    pressed: {backgroundColor: t.bg.userBubble},
    menu: {marginTop: layout.dialog.menuTop},
    // De borde a borde del cuadro, para que lo pulsado se marque entero.
    row: {
      marginHorizontal: -layout.composer.padLeft,
      paddingHorizontal: layout.composer.padLeft,
    },
    rowText: {color: t.text.primary},
    quiet: {
      flexShrink: 1,
      marginLeft: -layout.dialog.pillPadX,
      paddingHorizontal: layout.dialog.pillPadX,
      borderRadius: t.radii.pill,
    },
    quietText: {color: t.text.secondary},
    pair: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: layout.composer.controlGap,
      marginTop: layout.dialog.pairTop,
    },
    // El color del botón de enviar.
    main: {
      flexShrink: 1,
      marginLeft: 'auto',
      paddingHorizontal: layout.dialog.pillPadX,
      borderRadius: t.radii.pill,
      backgroundColor: t.send,
    },
    mainText: {color: t.onSend},
  });
