import React, {useCallback, useState} from 'react';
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

/** Lo que se le advierte al usuario antes de mandar la memoria a un remoto. */
export const REMOTE_MEMORY_WARNING =
  'con un modelo remoto, estos datos viajan al proveedor junto con cada mensaje. ' +
  'LocalMind no controla ni se hace responsable de lo que el proveedor haga con ' +
  'ellos: guardarlos, usarlos para entrenar sus modelos o compartirlos.';

const REFUSAL_TEXT = {
  vacío: 'escribe algo primero',
  repetido: 'ese dato ya está guardado',
  lleno: `la memoria está llena (${MAX_MEMORY_CHARS} caracteres): borra algo antes`,
} as const;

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
    Alert.alert('¿usar la memoria con proveedores remotos?', REMOTE_MEMORY_WARNING, [
      {text: 'cancelar', style: 'cancel'},
      {text: 'permitir', onPress: () => setMemory(saveMemorySwitches({remote: true}))},
    ]);
  };

  const add = () => {
    const refusal = addMemoryItem(draft, 'usuario');
    if (refusal) {
      setError(REFUSAL_TEXT[refusal]);
      return;
    }
    setDraft('');
    setError(null);
    reload();
  };

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <Text style={s.title}>memoria</Text>
        <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
          <Text style={s.closeText}>cerrar</Text>
        </Pressable>
      </View>

      <ScrollView
        style={s.fill}
        contentContainerStyle={[s.content, {paddingBottom: insets.bottom + U.bottom}]}
        keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <SwitchRow
            testID="memory-enabled"
            label="usar la memoria"
            help="el modelo recibe estos datos en cada conversación"
            on={memory.enabled}
            onToggle={() => setMemory(saveMemorySwitches({enabled: !memory.enabled}))}
            divider
          />
          <SwitchRow
            testID="memory-autosave"
            label="la ia guarda sola"
            help="cuando le cuentes algo duradero lo guarda y te avisa en la respuesta"
            on={memory.autoSave}
            onToggle={() => setMemory(saveMemorySwitches({autoSave: !memory.autoSave}))}
            divider
          />
          <SwitchRow
            testID="memory-remote"
            label="también con proveedores remotos"
            help={
              memory.remote
                ? 'permitido: la memoria viaja al proveedor con cada mensaje'
                : 'de fábrica solo la usan los modelos de este teléfono'
            }
            on={memory.remote}
            onToggle={toggleRemote}
          />
        </View>

        <Text style={s.sectionLabel}>
          {`DATOS · ${memory.items.length} · ${memoryChars(memory)}/${MAX_MEMORY_CHARS} CARACTERES`}
        </Text>
        <View style={s.card}>
          {memory.items.length === 0 && (
            <View style={[s.row, s.rowDivider]}>
              <Text style={s.help}>
                todavía nada. agrega un dato aquí o cuéntaselo al modelo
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
              placeholder="un dato, por ejemplo: prefiero respuestas cortas"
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
              <Text style={s.primaryText}>+ guardar</Text>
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
          {`${item.by === 'ia' ? 'lo guardó la ia' : 'lo guardaste tú'} · ${relativeTime(item.createdAt)}`}
        </Text>
        <View style={s.itemActions}>
          <Pressable
            testID={`memory-toggle-edit-${item.id}`}
            onPress={() => (editing === null ? setEditing(item.text) : finish())}
            accessibilityRole="button"
            hitSlop={space.unit * 2}>
            <Text style={s.actionText}>{editing === null ? 'editar' : 'listo'}</Text>
          </Pressable>
          <Pressable
            testID={`memory-remove-${item.id}`}
            onPress={() => {
              removeMemoryItem(item.id);
              onChange();
            }}
            accessibilityRole="button"
            hitSlop={space.unit * 2}>
            <Text style={s.actionText}>borrar</Text>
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
