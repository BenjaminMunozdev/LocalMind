import React, {memo, useCallback, useImperativeHandle, useRef, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import Icon from './Icon';
import type {Heat} from '../lib/heat';
import {imageUri} from '../lib/images';
import {useStyles, useTheme} from './ThemeProvider';
import {
  hairline,
  heatDot,
  icon,
  layout,
  radius,
  space,
  type,
  type Theme,
} from '../theme';
import {tr, useLanguage} from '../lib/i18n';

/** De un botón redondo de 36 a los 44 de zona táctil mínima. */
const BUTTON_SLOP = (space.touch - layout.composer.button) / 2;

export interface ComposerHandle {
  /** Sustituye el texto del cuadro (una sugerencia) o lo deriva del que hay (lo compartido). */
  setText: (text: string | ((current: string) => string)) => void;
  /** Abre el teclado en el cuadro. */
  focus: () => void;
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
  /** La temperatura del teléfono (ver useHeat), o null. */
  heat?: Heat | null;
  /** Margen inferior: el del diseño más el inset del sistema, si toca. */
  bottomPad: number;
  /** El modelo lee imágenes: se muestra «imagen» para adjuntar una. */
  canAttach?: boolean;
  /** Ruta de la imagen adjunta, si hay. */
  attachment?: string | null;
  onAttach?: () => void;
  onClearAttachment?: () => void;
  /** La tarjeta del documento adjunto («▤ informe.docx · 84 KB»), o null. */
  document?: string | null;
  onClearDocument?: () => void;
  /** Nombre del modelo, en el selector junto a «+». */
  modelLabel?: string;
  onOpenModels?: () => void;
  /** Se está editando un mensaje: lo dice encima, con «cancelar». */
  editing?: boolean;
  onCancelEdit?: () => void;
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
  heat = null,
  bottomPad,
  canAttach = false,
  attachment = null,
  onAttach,
  onClearAttachment,
  document = null,
  onClearDocument,
  modelLabel,
  onOpenModels,
  editing = false,
  onCancelEdit,
}: Props) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  useLanguage();
  const [text, setText] = useState('');
  const inputRef = useRef<TextInput>(null);

  useImperativeHandle(
    ref,
    () => ({setText, focus: () => inputRef.current?.focus()}),
    [],
  );

  const cancelEdit = useCallback(() => {
    setText('');
    onCancelEdit?.();
  }, [onCancelEdit]);

  // Una imagen sola también se puede mandar: la pantalla pone la pregunta.
  const canSend = ready && (text.trim().length > 0 || attachment !== null || document !== null);

  const send = useCallback(() => {
    if (onSend(text)) {
      setText('');
    }
  }, [onSend, text]);

  return (
    <View style={[s.wrap, {paddingBottom: bottomPad}]}>
      {editing && (
        <View style={s.editRow} testID="editing-bar">
          <Text style={s.editLabel}>{tr('chat.editando_mensaje')}</Text>
          <Pressable
            testID="cancel-edit"
            onPress={cancelEdit}
            hitSlop={BUTTON_SLOP}
            accessibilityRole="button"
            accessibilityLabel={tr('chat.cancelar_la_edicion')}>
            {({pressed}) => (
              <Text style={[s.attach, pressed && s.attachPressed]}>{tr('comun.cancelar')}</Text>
            )}
          </Pressable>
        </View>
      )}
      <View style={s.composer}>
        {attachment !== null && (
          <View style={s.attachmentRow} testID="attachment">
            <Image source={{uri: imageUri(attachment)}} style={s.thumb} />
            <Pressable
              testID="clear-attachment"
              onPress={onClearAttachment}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel={tr('chat.quitar_la_imagen')}>
              {({pressed}) => (
                <Text style={[s.attach, pressed && s.attachPressed]}>{tr('comun.quitar')}</Text>
              )}
            </Pressable>
          </View>
        )}
        {document !== null && (
          <View style={s.attachmentRow} testID="document">
            <Text style={s.fileCard} numberOfLines={1} ellipsizeMode="middle">
              {document}
            </Text>
            <Pressable
              testID="clear-document"
              onPress={onClearDocument}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel={tr('chat.quitar_el_documento')}>
              {({pressed}) => (
                <Text style={[s.attach, pressed && s.attachPressed]}>{tr('comun.quitar')}</Text>
              )}
            </Pressable>
          </View>
        )}
        {/*
          Crece hacia arriba hasta cinco líneas y a partir de ahí desplaza.
          `submitBehavior='submit'` mantiene el retorno como envío pese al
          multiline —los mensajes cortos son el caso de cada día—, así que el
          salto de línea entra pegando texto.
        */}
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          onSubmitEditing={send}
          placeholder={placeholder}
          placeholderTextColor={theme.text.secondary}
          selectionColor={theme.text.secondary}
          style={s.input}
          multiline
          submitBehavior="submit"
          returnKeyType="send"
          editable={editable}
        />
        <View style={s.controls}>
          <View style={s.left}>
            {canAttach && attachment === null && document === null && !streaming && (
              <Pressable
                testID="attach"
                onPress={onAttach}
                hitSlop={BUTTON_SLOP}
                accessibilityRole="button"
                accessibilityLabel={tr('chat.adjuntar_una_imagen_o_un')}
                style={({pressed}) => [s.round, s.roundOutline, pressed && s.pressed]}>
                <Icon name="plus" size={icon.send} tint={theme.text.secondary} />
              </Pressable>
            )}
            {modelLabel !== undefined && (
              <Pressable
                testID="open-models"
                onPress={onOpenModels}
                hitSlop={BUTTON_SLOP}
                accessibilityRole="button"
                accessibilityLabel={tr('chat.cambiar_de_modelo')}
                style={({pressed}) => [s.model, pressed && s.pressed]}>
                <Text style={s.modelText} numberOfLines={1} ellipsizeMode="middle">
                  {modelLabel}
                </Text>
                <Icon name="chevronDown" size={icon.chevron} tint={theme.text.secondary} />
              </Pressable>
            )}
          </View>
          {contextLabel !== null && (
            <Text style={s.context}>{contextLabel}</Text>
          )}
          {heat !== null && (
            <View
              testID="heat"
              style={s.heat}
              accessible
              accessibilityLabel={
                heat.hot ? tr('chat.telefono_caliente', {grados: heat.celsius}) : undefined
              }>
              <View style={[s.heatDot, heat.hot && s.heatDotHot]} />
              <Text style={s.modelText} numberOfLines={1}>
                {heat.hot
                  ? tr('chat.puede_ir_lento', {grados: heat.celsius})
                  : `${heat.celsius} °C`}
              </Text>
            </View>
          )}
          {streaming ? (
            <Pressable
              testID="stop"
              onPress={onStop}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel={tr('chat.detener')}
              style={[s.round, s.roundOn]}>
              <Icon
                name="stop"
                size={icon.stopSquare}
                tint={theme.onSend}
              />
            </Pressable>
          ) : (
            <Pressable
              testID="send"
              onPress={send}
              disabled={!canSend}
              hitSlop={BUTTON_SLOP}
              accessibilityRole="button"
              accessibilityLabel={tr('chat.enviar')}
              accessibilityState={{disabled: !canSend}}
              style={[s.round, canSend ? s.roundOn : s.roundOff]}>
              <Icon
                name="arrowUp"
                size={icon.send}
                tint={canSend ? theme.onSend : theme.text.disabled}
              />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

export default memo(Composer);

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: {paddingHorizontal: layout.composer.marginX},
    composer: {
      backgroundColor: t.bg.input,
      borderRadius: t.radii.composer,
      // Solo tsubaki: un borde de tinta, como impreso.
      borderWidth: t.composerBorder,
      borderColor: t.text.primary,
      paddingTop: layout.composer.padTop,
      paddingLeft: layout.composer.padLeft,
      paddingRight: layout.composer.padRight,
      paddingBottom: layout.composer.padBottom,
      gap: layout.composer.rowGap,
    },
    input: {
      ...type.input,
      color: t.text.primary,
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
    context: {...type.label, color: t.text.tertiary},
    heat: {flexDirection: 'row', alignItems: 'center', gap: layout.pill.gap},
    heatDot: {
      width: layout.pill.dot,
      height: layout.pill.dot,
      borderRadius: radius.pill,
      backgroundColor: t.success,
    },
    heatDotHot: {backgroundColor: heatDot},
    attachmentRow: {flexDirection: 'row', alignItems: 'center', gap: layout.composer.controlGap},
    fileCard: {
      ...type.label,
      flexShrink: 1,
      color: t.text.secondary,
      borderRadius: radius.pill,
      borderWidth: hairline,
      borderColor: t.text.tertiary,
      paddingVertical: layout.fileCard.padY,
      paddingHorizontal: layout.fileCard.padX,
    },
    thumb: {
      width: layout.attachment.thumb,
      height: layout.attachment.thumb,
      borderRadius: radius.listItem,
      backgroundColor: t.bg.app,
    },
    // Lo de la izquierda cede espacio: el nombre del modelo se recorta.
    left: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: layout.composer.controlGap,
    },
    roundOutline: {borderWidth: hairline, borderColor: t.border.control},
    pressed: {backgroundColor: t.bg.userBubble},
    model: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.unit,
      height: layout.composer.button,
      paddingHorizontal: layout.composer.controlGap,
      borderRadius: t.radii.pill,
    },
    modelText: {...type.label, color: t.text.secondary, flexShrink: 1},
    // Encima del cuadro mientras se edita un mensaje.
    editRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: layout.composer.editPadX,
      paddingBottom: layout.composer.editGap,
    },
    editLabel: {...type.label, color: t.text.secondary},
    attach: {...type.label, color: t.text.secondary},
    attachPressed: {color: t.text.primary},
    round: {
      width: layout.composer.button,
      height: layout.composer.button,
      borderRadius: t.radii.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    roundOn: {backgroundColor: t.send},
    roundOff: {backgroundColor: t.sendOff},
  });
