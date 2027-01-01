import React, {useCallback, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {Alert} from '../lib/dialog';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Toggle from '../components/Toggle';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  addMemoryItem,
  editMemoryItem,
  loadMemory,
  MAX_MEMORY_CHARS,
  MAX_MEMORY_ITEM_CHARS,
  memoryChars,
  removeMemoryItem,
  saveMemorySwitches,
  type Memory as MemoryState,
  type MemoryItem,
} from '../lib/storage';
import {relativeTime} from '../lib/time';
import {fontFamily, hairline, layout, space, type, type Theme} from '../theme';
import {tr} from '../lib/i18n';

/** Lo que se le advierte al usuario antes de mandar la memoria a un remoto. */
export const remoteMemoryWarning = () =>
  tr('memoria.con_un_modelo_remoto_estos');

const refusalText = () => ({
  vacío: tr('memoria.escribe_algo_primero'),
  repetido: tr('memoria.ese_dato_ya_esta_guardado'),
  lleno: tr('memoria.la_memoria_esta_llena_caracteres', {max: MAX_MEMORY_CHARS}),
});

/**
 * La memoria del usuario: lo que los modelos saben de él entre
 * conversaciones. Se ve, se edita y se borra aquí; el modelo también guarda
 * datos solo con [RECORDAR:…] si se le deja.
 */
export default function Memory({onClose}: {onClose: () => void}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [memory, setMemory] = useState<MemoryState>(() => loadMemory());
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => setMemory(loadMemory()), []);

  const toggleRemote = () => {
    if (memory.remote) {
      setMemory(saveMemorySwitches({remote: false}));
      return;
    }
    Alert.alert(tr('memoria.usar_la_memoria_con_proveedores'), remoteMemoryWarning(), [
      {text: tr('comun.cancelar'), style: 'cancel'},
      {text: tr('comun.permitir'), onPress: () => setMemory(saveMemorySwitches({remote: true}))},
    ]);
  };

  const add = () => {
    const refusal = addMemoryItem(draft, 'usuario');
    if (refusal) {
      setError(refusalText()[refusal]);
      return;
    }
    setDraft('');
    setError(null);
    reload();
  };

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <Text style={s.title}>{tr('comun.memoria')}</Text>
        <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
          <Text style={s.closeText}>{tr('comun.cerrar')}</Text>
        </Pressable>
      </View>

      <ScrollView
        style={s.fill}
        contentContainerStyle={[s.content, {paddingBottom: insets.bottom + U.bottom}]}
        keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <SwitchRow
            testID="memory-enabled"
            label={tr('memoria.usar_la_memoria')}
            help={tr('memoria.el_modelo_recibe_estos_datos')}
            on={memory.enabled}
            onToggle={() => setMemory(saveMemorySwitches({enabled: !memory.enabled}))}
            divider
          />
          <SwitchRow
            testID="memory-autosave"
            label={tr('memoria.la_ia_guarda_sola')}
            help={tr('memoria.cuando_le_cuentes_algo_duradero')}
            on={memory.autoSave}
            onToggle={() => setMemory(saveMemorySwitches({autoSave: !memory.autoSave}))}
            divider
          />
          <SwitchRow
            testID="memory-remote"
            label={tr('memoria.tambien_con_proveedores_remotos')}
            help={
              memory.remote
                ? tr('memoria.permitido_la_memoria_viaja_al')
                : tr('memoria.de_fabrica_solo_la_usan')
            }
            on={memory.remote}
            onToggle={toggleRemote}
          />
        </View>

        <Text style={s.sectionLabel}>
          {tr('memoria.datos_caracteres', {n: memory.items.length, usados: memoryChars(memory), max: MAX_MEMORY_CHARS})}
        </Text>
        <View style={s.card}>
          {memory.items.length === 0 && (
            <View style={[s.row, s.rowDivider]}>
              <Text style={s.help}>
                {tr('memoria.todavia_nada_agrega_un_dato')}
              </Text>
            </View>
          )}
          {memory.items.map(item => (
            <ItemRow key={item.id} item={item} onChange={reload} />
          ))}
          <View style={s.addRow}>
            <TextInput
              testID="memory-input"
              value={draft}
              onChangeText={t => {
                setDraft(t);
                setError(null);
              }}
              placeholder={tr('memoria.un_dato_por_ejemplo_prefiero')}
              placeholderTextColor={theme.text.disabled}
              maxLength={MAX_MEMORY_ITEM_CHARS}
              multiline
              style={s.input}
            />
            {error && <Text style={s.error}>{error}</Text>}
            <Pressable
              testID="memory-add"
              onPress={add}
              accessibilityRole="button"
              style={({pressed}) => [s.primary, pressed && s.primaryPressed]}>
              <Text style={s.primaryText}>{tr('memoria.guardar')}</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function SwitchRow({
  testID,
  label,
  help,
  on,
  onToggle,
  divider,
}: {
  testID: string;
  label: string;
  help: string;
  on: boolean;
  onToggle: () => void;
  divider?: boolean;
}) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{checked: on}}
      style={({pressed}) => [s.row, s.switchRow, divider && s.rowDivider, pressed && s.pressed]}>
      <View style={s.switchText}>
        <Text style={s.label}>{label}</Text>
        <Text style={s.help}>{help}</Text>
      </View>
      <Toggle on={on} />
    </Pressable>
  );
}

/** Un dato: se edita en su sitio y se borra. */
function ItemRow({item, onChange}: {item: MemoryItem; onChange: () => void}) {
  const s = useStyles(makeStyles);
  const [editing, setEditing] = useState<string | null>(null);
  const finish = () => {
    if (editing !== null && editing !== item.text) {
      editMemoryItem(item.id, editing);
      onChange();
    }
    setEditing(null);
  };
  return (
    <View style={[s.row, s.rowDivider, s.item]}>
      {editing === null ? (
        <Text style={s.label}>{item.text}</Text>
      ) : (
        <TextInput
          testID={`memory-edit-${item.id}`}
          value={editing}
          onChangeText={setEditing}
          maxLength={MAX_MEMORY_ITEM_CHARS}
          multiline
          autoFocus
          style={s.input}
        />
      )}
      <View style={s.itemFoot}>
        <Text style={s.help}>
          {`${item.by === 'ia' ? tr('memoria.lo_guardo_la_ia') : tr('memoria.lo_guardaste_tu')} · ${relativeTime(item.createdAt)}`}
        </Text>
        <View style={s.itemActions}>
          <Pressable
            testID={`memory-toggle-edit-${item.id}`}
            onPress={() => (editing === null ? setEditing(item.text) : finish())}
            accessibilityRole="button"
            hitSlop={space.unit * 2}>
            <Text style={s.actionText}>{editing === null ? tr('comun.editar') : tr('comun.listo')}</Text>
          </Pressable>
          <Pressable
            testID={`memory-remove-${item.id}`}
            onPress={() => {
              removeMemoryItem(item.id);
              onChange();
            }}
            accessibilityRole="button"
            hitSlop={space.unit * 2}>
            <Text style={s.actionText}>{tr('comun.borrar')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const U = layout.settingsUi;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    fill: {flex: 1},
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.screen,
      paddingTop: U.padTop,
    },
    title: {...type.greeting, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    closeText: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      color: t.text.secondary,
    },
    content: {paddingHorizontal: space.screen, paddingTop: U.sectionsGap, gap: U.labelGap},
    sectionLabel: {
      ...type.label,
      fontFamily: fontFamily.medium,
      letterSpacing: layout.sectionTracking,
      color: t.text.tertiary,
      marginHorizontal: U.labelIndent,
      marginTop: U.sectionsGap - U.labelGap,
    },
    card: {
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.card,
      overflow: 'hidden',
    },
    row: {padding: U.cardPad},
    rowDivider: {borderBottomWidth: hairline, borderBottomColor: t.border.divider},
    pressed: {backgroundColor: t.bg.input},
    switchRow: {flexDirection: 'row', alignItems: 'center', gap: U.switchGap},
    switchText: {flex: 1, gap: U.helpGap},
    label: {...type.body, color: t.text.primary},
    help: {...type.label, lineHeight: U.helpLineHeight, color: t.text.tertiary},
    item: {gap: U.helpGap},
    itemFoot: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: U.rowGap,
    },
    itemActions: {flexDirection: 'row', gap: U.switchGap},
    actionText: {...type.label, color: t.text.secondary},
    addRow: {padding: U.cardPad, gap: U.ctxGap},
    input: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      lineHeight: U.promptLineHeight,
      color: t.text.primary,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.chip,
      padding: U.promptInputPad,
    },
    error: {...type.label, color: t.text.primary},
    primary: {
      alignSelf: 'flex-start',
      height: U.primaryHeight,
      paddingHorizontal: U.primaryPadX,
      justifyContent: 'center',
      backgroundColor: t.text.primary,
      borderRadius: t.radii.pill,
    },
    primaryPressed: {opacity: 0.8},
    primaryText: {...type.suggestion, color: t.bg.app},
  });
