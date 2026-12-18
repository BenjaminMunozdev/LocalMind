import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {
  MAX_TOTAL_BYTES,
  type ChatIndex,
  type EngineTag,
  type SessionMeta,
} from '../lib/chats';
import {relativeTime} from '../lib/time';
import {useStyles} from '../components/ThemeProvider';
import {
  hairline,
  metric,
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

/** Motor y acelerador de un modelo local: "LiteRT · gpu", "llama.cpp · cpu". */
function engineLabel(engine: EngineTag): string {
  return `${engine.runtime === 'litert' ? 'LiteRT' : 'llama.cpp'} · ${engine.backend}`;
}

/* ─── Fila ─── */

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
  // Con qué se habló, y si la conversación llegó a salir del dispositivo:
  // basta un turno remoto para que el historial entero se haya enviado, así
  // que la marca se queda aunque luego se volviera a un .gguf.
  const meta = [
    `${session.blocks} ${session.blocks === 1 ? 'mensaje' : 'mensajes'}`,
    session.model && session.provider
      ? `${session.model} · ${session.provider.name}`
      : session.model && session.engine
      ? `${session.model} · ${engineLabel(session.engine)}`
      : session.model,
    session.leftDevice ? 'salió del dispositivo' : null,
    relativeTime(session.updatedAt),
  ]
    .filter(Boolean)
    .join(' · ');

  // Como en el selector de modelos: lo que abre la pulsación larga no se
  // descubre solo, así que la fila lo anuncia al tocarla.
  const [touched, setTouched] = useState(false);

  return (
    <Pressable
      testID={`session-${session.id}`}
      onPress={onPick}
      onLongPress={onOptions}
      onPressIn={() => setTouched(true)}
      onPressOut={() => setTouched(false)}
      style={[s.row, touched && s.pressed]}>
      <View style={s.rowHead}>
        <Text style={s.mark}>{open ? '›' : ''}</Text>
        <Text style={s.title} numberOfLines={1}>
          {session.favorite ? `★ ${session.title}` : session.title}
        </Text>
        {open && <Text style={s.current}>ABIERTA</Text>}
      </View>
      <View style={s.metaRow}>
        <Text style={s.meta}>{meta}</Text>
        {touched && <Text style={s.hint}>mantener para opciones</Text>}
      </View>
    </Pressable>
  );
}

/* ─── Pantalla ─── */

export default function History({
  llm,
  onClose,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
}) {
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState<ChatIndex>({
    sessions: [],
    dropped: 0,
    droppedAt: null,
  });

  const {listConversations, conversationVersion} = llm;

  useEffect(() => {
    setIndex(listConversations());
  }, [listConversations, conversationVersion]);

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

  // Favoritos arriba; dentro de cada grupo, el orden del índice (reciente primero).
  const favorites = index.sessions.filter(m => m.favorite);
  const recent = index.sessions.filter(m => !m.favorite);
  const rowOf = (session: SessionMeta) => (
    <SessionRow
      key={session.id}
      session={session}
      open={session.id === llm.currentConversationId}
      onPick={() => handlePick(session)}
      onOptions={() => handleOptions(session)}
    />
  );

  const totalBytes = index.sessions.reduce((sum, m) => sum + m.bytes, 0);
  const count = index.sessions.length;
  const headerMeta = [
    `${count} ${count === 1 ? 'conversación' : 'conversaciones'}`,
    `${size(totalBytes)} de ${size(MAX_TOTAL_BYTES)}`,
  ].join(' · ');

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.lead}>historial</Text>
          <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
            <Text style={s.actionText}>cerrar</Text>
          </Pressable>
        </View>
        <Text style={s.headerMeta}>{headerMeta}</Text>
      </View>

      {/* Arriba, como en las demás apps de chat. */}
      <Pressable
        testID="new-conversation"
        onPress={startNew}
        style={({pressed}) => [s.newChat, pressed && s.pressed]}>
        <Text style={s.newChatText}>+ nueva conversación</Text>
        <Text style={s.settingsHint}>la actual queda guardada aquí</Text>
      </Pressable>

      <ScrollView style={s.fill} showsVerticalScrollIndicator={false}>
        {count === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>
              Ninguna conversación guardada todavía. Se guardan solas al
              primer mensaje.
            </Text>
          </View>
        ) : favorites.length === 0 ? (
          recent.map(rowOf)
        ) : (
          <>
            <Text style={[s.section, s.sectionFirst]}>FAVORITOS</Text>
            {favorites.map(rowOf)}
            {recent.length > 0 && <Text style={s.section}>RECIENTES</Text>}
            {recent.map(rowOf)}
          </>
        )}
      </ScrollView>

      <View style={s.footer}>
        <Text
          style={[s.note, {paddingBottom: insets.bottom + metric.models.noteBottom}]}>
          {index.dropped > 0
            ? `${index.dropped} ${
                index.dropped === 1
                  ? 'conversación antigua salió'
                  : 'conversaciones antiguas salieron'
              } del historial al llegar al tope${
                index.droppedAt ? ` · ${relativeTime(index.droppedAt)}` : ''
              }. `
            : ''}
          mantén pulsada una fila para marcarla como favorita o borrarla.
        </Text>
      </View>
    </View>
  );
}

/* ─── Estilos ─── */

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    fill: {flex: 1},

    header: {
      paddingHorizontal: space.screen,
      paddingTop: metric.header.top,
      paddingBottom: metric.header.bottomLoose,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.subtle,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      minHeight: space.touch,
    },
    lead: {...type.headerTitle, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {...type.label, color: t.text.secondary},
    headerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.header.metaTop,
    },

    // Misma fila que el selector de modelos: mismo contenido y misma medida.
    row: {
      paddingHorizontal: space.screen,
      paddingTop: metric.models.rowTop,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    pressed: {backgroundColor: t.bg.input},
    rowHead: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: metric.models.markGap,
    },
    mark: {
      ...type.body,
      color: t.text.primary,
      width: metric.models.markWidth,
    },
    title: {
      ...type.item,
      lineHeight: metric.models.nameLineHeight,
      color: t.text.primary,
      flex: 1,
    },
    current: {...type.label, color: t.text.primary},
    metaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: metric.models.barGap,
      marginTop: metric.models.metaTop,
      paddingLeft: metric.models.metaIndent,
    },
    meta: {...type.label, color: t.text.tertiary},
    hint: {...type.label, color: t.text.secondary},

    // Como las secciones del selector de modelos.
    section: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.sectionTopLoose,
      paddingBottom: metric.settings.sectionGap,
    },
    sectionFirst: {paddingTop: metric.settings.sectionTop},

    empty: {
      paddingHorizontal: space.screen,
      paddingTop: metric.turn.top,
    },
    emptyText: {...type.secondary, color: t.text.tertiary},

    footer: {borderTopWidth: hairline, borderTopColor: t.border.subtle},
    newChat: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.screen,
      paddingVertical: metric.models.actionY,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    newChatText: {...type.label, color: t.text.primary},
    settingsHint: {...type.label, color: t.text.tertiary},
    note: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.models.noteTop,
    },
  });
