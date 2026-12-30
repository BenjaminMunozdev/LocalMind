import React, {memo, useCallback, useEffect, useState} from 'react';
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
  MAX_SESSIONS,
  MAX_TOTAL_BYTES,
  type ChatIndex,
  type SessionMeta,
} from '../lib/chats';
import {exportChats, pickAndImportChats} from '../lib/chats/transfer';
import {saveChats} from '../lib/export/save';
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
import {tr, useLanguage} from '../lib/i18n';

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

const groupLabel = (group: HistoryGroup): string =>
  ({hoy: tr('historial.hoy'), semana: tr('historial.esta_semana'), antes: tr('historial.antes')}[group]);

/**
 * Con memo: el panel siempre está montado y se redibuja con cada cambio de
 * estado del modelo. Con 100 filas eso costaba 50 ms en el teléfono.
 */
const SessionRow = memo(function SessionRowInner({
  session,
  open,
  onPick,
  onOptions,
}: {
  session: SessionMeta;
  open: boolean;
  onPick: (session: SessionMeta) => void;
  onOptions: (session: SessionMeta) => void;
}) {
  const s = useStyles(makeStyles);
  useLanguage();
  // Cuántos mensajes y con qué modelo. Si algún turno salió del dispositivo
  // se dice: basta uno remoto para que el historial entero se haya enviado,
  // así que la marca se queda aunque luego se volviera a un modelo local.
  const meta = [
    session.blocks === 1 ? tr('historial.1_mensaje') : tr('historial.mensajes', {n: session.blocks}),
    session.model ? modelLabel(session.model) : null,
    session.leftDevice ? tr('historial.salio_del_dispositivo') : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      testID={`session-${session.id}`}
      onPress={() => onPick(session)}
      onLongPress={() => onOptions(session)}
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
});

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

  // Sueltas, porque `llm` es otro objeto en cada redibujado y ellas no.
  const {
    listConversations,
    conversationVersion,
    openConversation,
    deleteConversation,
    setConversationFavorite,
  } = llm;

  // El panel queda montado: además de al cambiar de conversación, la lista se
  // relee al asomar, para que salga la que se está escribiendo.
  useEffect(() => {
    setIndex(listConversations());
  }, [listConversations, conversationVersion, reveal]);

  const handlePick = useCallback(
    (session: SessionMeta) => {
      openConversation(session.id);
      onClose();
    },
    [openConversation, onClose],
  );

  const confirmDelete = useCallback(
    (session: SessionMeta) => {
      Alert.alert(
        tr('historial.borrar_conversacion'),
        tr('historial.se_borra_del_dispositivo_no', {titulo: session.title}),
        [
          {text: tr('comun.cancelar'), style: 'cancel'},
          {
            text: tr('comun.borrar'),
            style: 'destructive',
            onPress: () => {
              deleteConversation(session.id);
              setIndex(listConversations());
            },
          },
        ],
      );
    },
    [deleteConversation, listConversations],
  );

  // Las favoritas se quedan. La lista se relee al confirmar.
  const confirmDeleteAll = useCallback((n: number, favorites: number) => {
    Alert.alert(
      tr('historial.borrar_todo'),
      [
        tr('historial.borrar_todo_aviso', {n}),
        favorites > 0 && tr('historial.borrar_todo_favoritas', {n: favorites}),
      ]
        .filter(Boolean)
        .join('\n\n'),
      [
        {text: tr('comun.cancelar'), style: 'cancel'},
        {
          text: tr('comun.borrar'),
          style: 'destructive',
          onPress: () => {
            listConversations()
              .sessions.filter(m => !m.favorite)
              .forEach(m => deleteConversation(m.id));
            setIndex(listConversations());
          },
        },
      ],
    );
  }, [deleteConversation, listConversations]);

  const exportSessions = useCallback((sessions: SessionMeta[]) => {
    const save = async () => {
      const result = await exportChats(sessions)
        .then(json => saveChats(json, sessions.length))
        .catch(() => 'failed' as const);
      if (result !== 'cancelled') {
        Alert.alert(
          tr('historial.exportar_conversaciones'),
          result === 'saved' ? tr('chat.guardado') : tr('comun.no_se_pudo_guardar'),
        );
      }
    };
    Alert.alert(tr('historial.exportar_conversaciones'), tr('historial.exportar_aviso'), [
      {text: tr('comun.cancelar'), style: 'cancel'},
      {text: tr('historial.exportar'), onPress: save},
    ]);
  }, []);

  const importSessions = useCallback(async () => {
    let message: string;
    try {
      const result = await pickAndImportChats();
      if (!result) {
        return;
      }
      setIndex(listConversations());
      message = [
        tr('historial.importadas', {n: result.added}),
        result.repeated > 0 && tr('historial.importar_repetidas', {n: result.repeated}),
        result.failed > 0 && tr('historial.importar_fallidas', {n: result.failed}),
        result.full > 0 &&
          tr('historial.importar_no_caben', {
            n: result.full,
            tope: MAX_SESSIONS,
            max: size(MAX_TOTAL_BYTES),
          }),
      ]
        .filter(Boolean)
        .join('\n');
    } catch (e) {
      console.warn(`[importar] ${String(e)}`);
      message = tr('historial.importar_no_sirve');
    }
    Alert.alert(tr('historial.importar_conversaciones'), message);
  }, [listConversations]);

  // Mantener pulsada una fila: favorita (o quitarla), exportarla o borrarla.
  // Android admite tres botones: se cierra tocando fuera.
  const handleOptions = useCallback(
    (session: SessionMeta) => {
      Alert.alert(session.title, undefined, [
        {text: tr('comun.borrar'), style: 'destructive', onPress: () => confirmDelete(session)},
        {text: tr('historial.exportar'), onPress: () => exportSessions([session])},
        {
          text: session.favorite ? tr('historial.quitar_de_favoritos') : tr('historial.favorito'),
          onPress: () => {
            setConversationFavorite(session.id, !session.favorite);
            setIndex(listConversations());
          },
        },
      ], {cancelable: true});
    },
    [setConversationFavorite, listConversations, confirmDelete, exportSessions],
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
    {key: 'favoritas', label: tr('historial.favoritas'), sessions: shown.filter(m => m.favorite)},
    ...(['hoy', 'semana', 'antes'] as const).map(g => ({
      key: g,
      label: groupLabel(g),
      sessions: shown.filter(m => !m.favorite && historyGroup(m.updatedAt, now) === g),
    })),
  ].filter(g => g.sessions.length > 0);

  const totalBytes = index.sessions.reduce((sum, m) => sum + m.bytes, 0);
  const count = index.sessions.length;
  const favorites = index.sessions.filter(m => m.favorite).length;
  // Una respuesta en curso volvería a guardar su conversación al terminar.
  const generating = llm.status === 'generating';
  const dropped =
    index.dropped > 0
      ? (index.dropped === 1
          ? tr('historial.1_conversacion_antigua_salio_del')
          : tr('historial.conversaciones_antiguas_salieron_del_historial', {n: index.dropped})) +
        `${index.droppedAt ? ` · ${relativeTime(index.droppedAt).replace(/\.$/, '')}` : ''}. `
      : '';
  const footer = [
    count === 1 ? tr('historial.1_conversacion') : tr('historial.conversaciones', {n: count}),
    tr('historial.de', {total: size(totalBytes), max: size(MAX_TOTAL_BYTES)}),
    tr('historial.manten_pulsada_una_fila_para'),
  ].join(' · ');

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <Text style={s.lead}>{tr('historial.historial')}</Text>
        <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
          <Text style={s.actionText}>{tr('comun.cerrar')}</Text>
        </Pressable>
      </View>

      <View style={s.search}>
        <Icon name="search" size={icon.inline} tint={theme.text.tertiary} />
        <TextInput
          testID="history-search"
          value={query}
          onChangeText={setQuery}
          placeholder={tr('historial.buscar_conversaciones')}
          placeholderTextColor={theme.text.tertiary}
          selectionColor={theme.text.secondary}
          accessibilityLabel={tr('historial.buscar_conversaciones')}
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
        <Text style={s.newChatText}>{tr('historial.nueva_conversacion')}</Text>
      </Pressable>

      <ScrollView
        style={s.fill}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {count === 0 ? (
          <Text style={s.emptyText}>
            {tr('historial.ninguna_conversacion_guardada_todavia_se')}
          </Text>
        ) : groups.length === 0 ? (
          <Text style={s.emptyText}>{tr('historial.ninguna_conversacion_con', {texto: query.trim()})}</Text>
        ) : (
          groups.map(g => (
            <View key={g.key} style={s.group}>
              <Text style={s.groupLabel}>{g.label}</Text>
              {g.sessions.map(session => (
                <SessionRow
                  key={session.id}
                  session={session}
                  open={session.id === llm.currentConversationId}
                  onPick={handlePick}
                  onOptions={handleOptions}
                />
              ))}
            </View>
          ))
        )}
      </ScrollView>

      <View style={s.transfer}>
        {count > 0 && (
          <Pressable
            testID="export-all"
            onPress={() => exportSessions(index.sessions)}
            accessibilityRole="button"
            style={s.action}>
            <Text style={s.actionText}>{tr('historial.exportar_todo')}</Text>
          </Pressable>
        )}
        <Pressable
          testID="import-chats"
          onPress={importSessions}
          accessibilityRole="button"
          style={s.action}>
          <Text style={s.actionText}>{tr('historial.importar')}</Text>
        </Pressable>
        {count > favorites && (
          <Pressable
            testID="delete-all"
            disabled={generating}
            onPress={() => confirmDeleteAll(count - favorites, favorites)}
            accessibilityRole="button"
            accessibilityState={{disabled: generating}}
            style={s.action}>
            <Text style={[s.actionText, generating && s.actionOff]}>
              {tr('historial.borrar_todo')}
            </Text>
          </Pressable>
        )}
      </View>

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
    actionOff: {color: t.text.tertiary},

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

    transfer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: H.groupTop,
      paddingHorizontal: H.groupLabelIndent,
    },

    footer: {
      ...type.label,
      color: t.text.tertiary,
      paddingTop: H.footerTop,
      paddingHorizontal: H.groupLabelIndent,
    },
  });
