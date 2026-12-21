import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {
  MAX_TOTAL_BYTES,
  type ChatIndex,
  type SessionMeta,
} from '../lib/chats';
import {historyGroup, historyWhen, relativeTime, type HistoryGroup} from '../lib/time';
import Icon from '../components/Icon';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  fontFamily,
  hairline,
  icon,
  layout,
  space,
  type,
  type Theme,
} from '../theme';

const KB = 1024;
const MB = 1024 * 1024;

function size(bytes: number): string {
  if (bytes >= MB) {
    return `${(bytes / MB).toFixed(1)} MB`;
  }
  if (bytes === 0) {
    return '0 KB';
  }
  // Una conversación de dos líneas no son 0 KB: se redondea hacia arriba.
  return `${Math.max(1, Math.round(bytes / KB))} KB`;
}

/* ─── Fila ─── */

/** Nombre del modelo sin la extensión del archivo; un remoto va tal cual. */
function modelLabel(model: string): string {
  return model.replace(/\.(gguf|litertlm)$/i, '');
}

/** Para buscar sin que importen mayúsculas ni tildes. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const GROUP_LABEL: Record<HistoryGroup, string> = {
  hoy: 'HOY',
  semana: 'ESTA SEMANA',
  antes: 'ANTES',
};

function SessionRow({
  session,
  open,
  onPick,
  onOptions,
}: {
  session: SessionMeta;
  open: boolean;
  onPick: () => void;
  onOptions: () => void;
}) {
  const s = useStyles(makeStyles);
  // Cuántos mensajes y con qué modelo. Si algún turno salió del dispositivo
  // se dice: basta uno remoto para que el historial entero se haya enviado,
  // así que la marca se queda aunque luego se volviera a un modelo local.
  const meta = [
    `${session.blocks} ${session.blocks === 1 ? 'mensaje' : 'mensajes'}`,
    session.model ? modelLabel(session.model) : null,
    session.leftDevice ? 'salió del dispositivo' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      testID={`session-${session.id}`}
      onPress={onPick}
      onLongPress={onOptions}
      accessibilityState={{selected: open}}
      style={({pressed}) => [s.row, open && s.rowOpen, pressed && s.pressed]}>
      <View style={s.rowHead}>
        <Text style={s.title} numberOfLines={1}>
          {session.favorite ? `★ ${session.title}` : session.title}
        </Text>
        <Text style={s.when}>{historyWhen(session.updatedAt)}</Text>
      </View>
      <Text style={s.meta} numberOfLines={1}>
        {meta}
      </Text>
    </Pressable>
  );
}

/* ─── Pantalla ─── */

export default function History({
  llm,
  onClose,
  reveal = 0,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
  /** Cambia cada vez que el panel asoma: entonces se relee la lista. */
  reveal?: number;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState<ChatIndex>({
    sessions: [],
    dropped: 0,
    droppedAt: null,
  });
  const [query, setQuery] = useState('');

  const {listConversations, conversationVersion} = llm;

  // El panel queda montado: además de al cambiar de conversación, la lista se
  // relee al asomar, para que salga la que se está escribiendo.
  useEffect(() => {
    setIndex(listConversations());
  }, [listConversations, conversationVersion, reveal]);

  const handlePick = useCallback(
    (session: SessionMeta) => {
      llm.openConversation(session.id);
      onClose();
    },
    [llm, onClose],
  );

  const confirmDelete = useCallback(
    (session: SessionMeta) => {
      Alert.alert(
        'borrar conversación',
        `«${session.title}» se borra del dispositivo. No hay forma de recuperarla.`,
        [
          {text: 'cancelar', style: 'cancel'},
          {
            text: 'borrar',
            style: 'destructive',
            onPress: () => {
              llm.deleteConversation(session.id);
              setIndex(llm.listConversations());
            },
          },
        ],
      );
    },
    [llm],
  );

  // Mantener pulsada una fila: marcarla como favorita (o quitarla) o borrarla.
  const handleOptions = useCallback(
    (session: SessionMeta) => {
      Alert.alert(session.title, undefined, [
        {text: 'cancelar', style: 'cancel'},
        {text: 'borrar', style: 'destructive', onPress: () => confirmDelete(session)},
        {
          text: session.favorite ? 'quitar de favoritos' : '★ favorito',
          onPress: () => {
            llm.setConversationFavorite(session.id, !session.favorite);
            setIndex(llm.listConversations());
          },
        },
      ]);
    },
    [llm, confirmDelete],
  );

  // Con la conversación abierta vacía no hay nada que archivar: solo vuelve.
  const startNew = useCallback(() => {
    if (llm.hasConversation()) {
      llm.newConversation();
    }
    onClose();
  }, [llm, onClose]);

  // El buscador filtra por título, en memoria: son pocas y ya están cargadas.
  const needle = fold(query.trim());
  const shown = needle
    ? index.sessions.filter(m => fold(m.title).includes(needle))
    : index.sessions;

  // Favoritas arriba; el resto por la última actividad. Dentro de cada grupo,
  // el orden del índice (reciente primero).
  const now = Date.now();
  const groups: {key: string; label: string; sessions: SessionMeta[]}[] = [
    {key: 'favoritas', label: 'FAVORITAS', sessions: shown.filter(m => m.favorite)},
    ...(['hoy', 'semana', 'antes'] as const).map(g => ({
      key: g,
      label: GROUP_LABEL[g],
      sessions: shown.filter(m => !m.favorite && historyGroup(m.updatedAt, now) === g),
    })),
  ].filter(g => g.sessions.length > 0);

  const totalBytes = index.sessions.reduce((sum, m) => sum + m.bytes, 0);
  const count = index.sessions.length;
  const dropped =
    index.dropped > 0
      ? `${index.dropped} ${
          index.dropped === 1
            ? 'conversación antigua salió'
            : 'conversaciones antiguas salieron'
        } del historial al llegar al tope${
          index.droppedAt ? ` · ${relativeTime(index.droppedAt)}` : ''
        }. `
      : '';
  const footer = [
    `${count} ${count === 1 ? 'conversación' : 'conversaciones'}`,
    `${size(totalBytes)} de ${size(MAX_TOTAL_BYTES)}`,
    'mantén pulsada una fila para marcarla como favorita o borrarla',
  ].join(' · ');

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <Text style={s.lead}>historial</Text>
        <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
          <Text style={s.actionText}>cerrar</Text>
        </Pressable>
      </View>

      <View style={s.search}>
        <Icon name="search" size={icon.inline} tint={theme.text.tertiary} />
        <TextInput
          testID="history-search"
          value={query}
          onChangeText={setQuery}
          placeholder="buscar conversaciones"
          placeholderTextColor={theme.text.tertiary}
          selectionColor={theme.text.secondary}
          accessibilityLabel="buscar conversaciones"
          autoCorrect={false}
          returnKeyType="search"
          style={s.searchInput}
        />
      </View>

      <Pressable
        testID="new-conversation"
        onPress={startNew}
        accessibilityRole="button"
        style={({pressed}) => [s.newChat, pressed && s.pressed]}>
        <Icon name="plus" size={icon.inline} tint={theme.text.primary} />
        <Text style={s.newChatText}>nueva conversación</Text>
      </Pressable>

      <ScrollView
        style={s.fill}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {count === 0 ? (
          <Text style={s.emptyText}>
            Ninguna conversación guardada todavía. Se guardan solas al primer
            mensaje.
          </Text>
        ) : groups.length === 0 ? (
          <Text style={s.emptyText}>{`ninguna conversación con «${query.trim()}»`}</Text>
        ) : (
          groups.map(g => (
            <View key={g.key} style={s.group}>
              <Text style={s.groupLabel}>{g.label}</Text>
              {g.sessions.map(session => (
                <SessionRow
                  key={session.id}
                  session={session}
                  open={session.id === llm.currentConversationId}
                  onPick={() => handlePick(session)}
                  onOptions={() => handleOptions(session)}
                />
              ))}
            </View>
          ))
        )}
      </ScrollView>

      <Text
        style={[
          s.footer,
          {paddingBottom: insets.bottom + layout.history.footerBottom},
        ]}>
        {dropped}
        {footer}
      </Text>
    </View>
  );
}

/* ─── Estilos ─── */

const H = layout.history;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app, paddingHorizontal: space.screen},
    fill: {flex: 1},

    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: H.padTop,
    },
    lead: {...type.greeting, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      color: t.text.secondary,
    },

    search: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: H.searchGap,
      height: H.searchHeight,
      marginTop: H.padTop,
      paddingHorizontal: H.searchPadX,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.chip,
    },
    searchInput: {
      ...type.input,
      flex: 1,
      color: t.text.primary,
      padding: 0,
      margin: 0,
    },

    newChat: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: H.searchGap,
      height: H.newChatHeight,
      marginTop: H.newChatTop,
      paddingHorizontal: H.searchPadX,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.chip,
    },
    newChatText: {...type.item, color: t.text.primary},

    group: {marginTop: H.groupTop, gap: H.rowGap},
    groupLabel: {
      ...type.label,
      fontFamily: fontFamily.medium,
      letterSpacing: layout.sectionTracking,
      color: t.text.tertiary,
      marginLeft: H.groupLabelIndent,
      marginBottom: H.groupLabelBottom,
    },
    row: {
      gap: H.rowLineGap,
      paddingVertical: H.rowPadY,
      paddingHorizontal: H.rowPadX,
      borderRadius: t.radii.chip,
    },
    rowOpen: {backgroundColor: t.bg.input},
    pressed: {backgroundColor: t.bg.card},
    rowHead: {flexDirection: 'row', alignItems: 'center', gap: H.rowSideGap},
    title: {...type.item, color: t.text.primary, flex: 1},
    when: {...type.label, color: t.text.tertiary},
    meta: {...type.label, color: t.text.tertiary},

    emptyText: {...type.secondary, color: t.text.tertiary, marginTop: H.groupTop},

    footer: {
      ...type.label,
      color: t.text.tertiary,
      paddingTop: H.footerTop,
      paddingHorizontal: H.groupLabelIndent,
    },
  });
