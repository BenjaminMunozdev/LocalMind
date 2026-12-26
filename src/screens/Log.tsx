import React, {useMemo, useState, useSyncExternalStore} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import CopyAction from '../components/CopyAction';
import {useStyles} from '../components/ThemeProvider';
import {
  filterLog,
  logText,
  recentLog,
  subscribeLog,
  type LogEntry,
  type LogFilter,
} from '../lib/logBuffer';
import {LOG_FILE_NAME} from '../lib/logFile';
import {fontFamily, hairline, layout, space, type, type Theme} from '../theme';
import {tr} from '../lib/i18n';

const filters = (): {id: LogFilter; label: string}[] => [
  {id: 'todo', label: tr('registro.todo')},
  {id: 'busqueda', label: tr('registro.busquedas')},
  {id: 'modelo', label: tr('comun.modelo')},
  {id: 'proveedor', label: tr('comun.proveedor')},
  {id: 'turno', label: tr('registro.respuestas')},
  {id: 'memoria', label: tr('comun.memoria')},
  {id: 'errores', label: tr('registro.errores')},
];

/**
 * Lo que hizo la app en esta sesión: búsquedas, cargas de modelo, turnos,
 * cierres por memoria. Lee las mismas líneas que van al archivo de registro,
 * sin el ruido de diagnóstico. Lo más nuevo, arriba.
 */
export default function Log({onClose}: {onClose: () => void}) {
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const all = useSyncExternalStore(subscribeLog, recentLog);
  const [filter, setFilter] = useState<LogFilter>('todo');
  const shown = useMemo(() => filterLog(all, filter), [all, filter]);
  const newestFirst = useMemo(() => [...shown].reverse(), [shown]);

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>{tr('registro.registro')}</Text>
          <View style={s.headerActions}>
            {shown.length > 0 && <CopyAction text={logText(shown)} testID="log-copy" />}
            <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
              <Text style={s.closeText}>{tr('comun.cerrar')}</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.chips}>
          {filters().map(f => (
            <Pressable
              key={f.id}
              testID={`log-filter-${f.id}`}
              onPress={() => setFilter(f.id)}
              accessibilityRole="button"
              accessibilityState={{selected: filter === f.id}}
              style={[s.chip, filter === f.id && s.chipOn]}>
              <Text style={[s.chipText, filter === f.id && s.chipTextOn]}>{f.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <FlatList
        style={s.fill}
        data={newestFirst}
        keyExtractor={e => String(e.id)}
        renderItem={({item}) => <Row entry={item} />}
        contentContainerStyle={[s.list, {paddingBottom: insets.bottom + layout.logUi.bottom}]}
        ListEmptyComponent={
          <Text style={s.empty}>
            {all.length === 0
              ? tr('registro.todavia_no_hay_nada_en')
              : tr('registro.nada_de_esto_en_esta')}
          </Text>
        }
        ListFooterComponent={
          <Text style={s.footer}>
            {tr('registro.solo_esta_sesion_el_registro', {archivo: LOG_FILE_NAME})}
          </Text>
        }
      />
    </View>
  );
}

/** Una línea; las largas se abren al tocarlas. */
function Row({entry}: {entry: LogEntry}) {
  const s = useStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const meta = [entry.time, entry.tag, entry.level].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => setOpen(o => !o)}
      accessibilityRole="button"
      accessibilityHint={open ? tr('registro.pliega_la_linea') : tr('registro.muestra_la_linea_completa')}
      style={s.row}>
      <Text style={[s.meta, entry.level !== null && s.metaAlert]}>{meta}</Text>
      <Text
        style={s.text}
        numberOfLines={open ? undefined : layout.logUi.collapsedLines}
        selectable={open}>
        {entry.text}
      </Text>
    </Pressable>
  );
}

const L = layout.logUi;
const U = layout.settingsUi;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    fill: {flex: 1},
    header: {paddingHorizontal: space.screen, paddingTop: U.padTop},
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    headerActions: {flexDirection: 'row', alignItems: 'center', gap: space.unit * 2},
    title: {...type.greeting, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    closeText: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      color: t.text.secondary,
    },
    chips: {gap: L.chipGap, paddingTop: L.chipsTop},
    chip: {
      height: L.chipHeight,
      paddingHorizontal: L.chipPadX,
      justifyContent: 'center',
      borderRadius: t.radii.chip,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      backgroundColor: t.bg.card,
    },
    chipOn: {backgroundColor: t.accent.fill, borderColor: t.accent.fill},
    chipText: {...type.label, color: t.text.secondary},
    chipTextOn: {color: t.accent.on},
    list: {paddingHorizontal: space.screen, paddingTop: L.listTop, gap: L.rowGap},
    row: {
      paddingVertical: L.rowPadY,
      paddingHorizontal: L.rowPadX,
      gap: L.rowLineGap,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.chip,
    },
    meta: {...type.label, color: t.text.tertiary},
    metaAlert: {color: t.text.primary, fontFamily: fontFamily.medium},
    text: {...type.mono, lineHeight: L.textLineHeight, color: t.text.secondary},
    empty: {...type.secondary, color: t.text.tertiary, paddingTop: L.listTop},
    footer: {
      ...type.label,
      lineHeight: U.noteLineHeight,
      color: t.text.tertiary,
      paddingTop: L.listTop,
    },
  });
