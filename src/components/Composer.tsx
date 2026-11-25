import React, {memo, useCallback, useImperativeHandle, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import Icon from './Icon';
import {color, icon, layout, radius, space, type} from '../theme';

/** De un botón redondo de 36 a los 44 de zona táctil mínima. */
const BUTTON_SLOP = (space.touch - layout.composer.button) / 2;

export interface ComposerHandle {
  /** Sustituye el texto del cuadro, p. ej. al tocar una sugerencia. */
  setText: (text: string) => void;
}

interface Props {
  ref?: React.Ref<ComposerHandle>;
  placeholder: string;
  editable: boolean;
  /** Hay modelo listo para recibir el mensaje. */
  ready: boolean;
  streaming: boolean;
  /**
   * Entrega el texto. Devuelve true si se consumió y hay que vaciar el
   * cuadro; false si no pudo enviarse y el texto se queda.
   */
  onSend: (text: string) => boolean;
  onStop: () => void;
  /** "3.2k / 8.0k", solo cuando el contexto pasa del umbral. */
  contextLabel: string | null;
  /** Margen inferior: el del diseño más el inset del sistema, si toca. */
  bottomPad: number;
}

/**
 * Cuadro de texto con sus controles.
 *
 * El texto vive aquí y no en la pantalla: si viviera arriba, cada letra
 * volvería a renderizar la conversación entera. Memoizado, y la pantalla le
 * pasa callbacks estables, así que tampoco se redibuja con cada token.
 */
function Composer({
  ref,
  placeholder,
  editable,
  ready,
  streaming,
  onSend,
  onStop,
  contextLabel,
  bottomPad,
}: Props) {
  const [text, setText] = useState('');

  useImperativeHandle(ref, () => ({setText}), []);

  const canSend = ready && text.trim().length > 0;

  const send = useCallback(() => {
    if (onSend(text)) {
      setText('');
    }
  }, [onSend, text]);

  return (
    <View style={[s.wrap, {paddingBottom: bottomPad}]}>
      <View style={s.composer}>
        {/*
          Crece hacia arriba hasta cinco líneas y a partir de ahí desplaza.
          `submitBehavior='submit'` mantiene el retorno como envío pese al
          multiline —los mensajes cortos son el caso de cada día—, así que el
          salto de línea entra pegando texto.
        */}
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={send}
          placeholder={placeholder}
          placeholderTextColor={color.text.secondary}
          selectionColor={color.text.secondary}
          style={s.input}
          multiline
          submitBehavior="submit"
          returnKeyType="send"
          editable={editable}
        />
        <View style={s.controls}>
          {contextLabel !== null && (
            <Text style={s.context}>{contextLabel}</Text>
          )}
          {streaming ? (
            <Pressable
              testID="stop"
              onPress={onStop}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel="Detener"
              style={[s.round, s.roundOn]}>
              <Icon
                name="stop"
                size={icon.stopSquare}
                tint={color.button.primaryText}
              />
            </Pressable>
          ) : (
            <Pressable
              testID="send"
              onPress={send}
              disabled={!canSend}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel="Enviar"
              accessibilityState={{disabled: !canSend}}
              style={[s.round, canSend ? s.roundOn : s.roundOff]}>
              <Icon
                name="arrowUp"
                size={icon.send}
                tint={canSend ? color.button.primaryText : color.text.disabled}
              />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

export default memo(Composer);

const s = StyleSheet.create({
  wrap: {paddingHorizontal: layout.composer.marginX},
  composer: {
    backgroundColor: color.bg.input,
    borderRadius: radius.composer,
    paddingTop: layout.composer.padTop,
    paddingLeft: layout.composer.padLeft,
    paddingRight: layout.composer.padRight,
    paddingBottom: layout.composer.padBottom,
    gap: layout.composer.rowGap,
  },
  input: {
    ...type.input,
    color: color.text.primary,
    maxHeight: layout.composer.inputMaxHeight,
    padding: 0,
    margin: 0,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: layout.composer.controlGap,
  },
  context: {...type.label, color: color.text.tertiary},
  round: {
    width: layout.composer.button,
    height: layout.composer.button,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundOn: {backgroundColor: color.button.primaryBg},
  roundOff: {backgroundColor: color.border.control},
});
