import React, {useCallback, useEffect, useState} from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {Alert} from '../lib/dialog';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ProviderError} from '../lib/openai/errors';
import {
  deleteProvider,
  DraftError,
  hostOf,
  keyNeedsAttention,
  keyStateLabel,
  keyStateOf,
  probeProvider,
  providerPresets,
  saveProvider,
  type DraftField,
  type KeyChange,
  type KeyState,
  type ProviderDraft,
  type ProviderPreset,
} from '../lib/providers';
import {SecretStoreError} from '../lib/secrets';
import {loadProvider, MAX_PROVIDER_NAME} from '../lib/storage';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  fontFamily,
  hairline,
  metric,
  space,
  type,
  type Theme,
} from '../theme';
import {tr} from '../lib/i18n';

/** Estado de la prueba de conexión. */
type Probe =
  | {kind: 'idle'}
  | {kind: 'running'}
  | {kind: 'ok'; models: number}
  | {kind: 'failed'; message: string};

function SectionLabel({children, first}: {children: string; first?: boolean}) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.section, first ? s.sectionFirst : s.sectionNext]}>
      {children}
    </Text>
  );
}

/** Mensaje de un fallo, sin nada que no sea nuestro. */
function messageOf(err: unknown): string {
  if (
    err instanceof DraftError ||
    err instanceof ProviderError ||
    err instanceof SecretStoreError
  ) {
    return err.message;
  }
  return tr('proveedor.algo_fallo_y_no_se');
}

/* ─── Pantalla ─── */

/**
 * Alta y edición de un proveedor compatible con OpenAI.
 *
 * La clave se escribe una vez y no se vuelve a mostrar: al editar, solo se
 * puede sustituir. Mientras está en el formulario vive en el estado de esta
 * pantalla, que desaparece al cerrarla.
 */
export default function Provider({
  providerId,
  onClose,
}: {
  /** null para uno nuevo. */
  providerId: string | null;
  onClose: () => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [existing] = useState(() => (providerId ? loadProvider(providerId) : null));

  const [name, setName] = useState(existing?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? '');
  const [needsKey, setNeedsKey] = useState(existing?.hasKey ?? true);
  const [keyInput, setKeyInput] = useState('');
  /** Al editar, la clave guardada se conserva hasta que se pide cambiarla. */
  const [replacing, setReplacing] = useState(false);
  const [keyState, setKeyState] = useState<KeyState | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const [errors, setErrors] = useState<Partial<Record<DraftField, string>>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe>({kind: 'idle'});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!existing) {
      return;
    }
    let cancelled = false;
    keyStateOf(existing).then(state => {
      if (!cancelled) {
        setKeyState(state);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [existing]);

  // Una clave perdida o ilegible no se puede conservar: hay que ponerla.
  const savedKeyUsable = Boolean(
    existing?.hasKey && keyState !== null && !keyNeedsAttention(keyState),
  );
  const showKeyInput = needsKey && (!savedKeyUsable || replacing);

  const keyChange = (): KeyChange => {
    if (!needsKey) {
      return {kind: 'none'};
    }
    return showKeyInput ? {kind: 'set', value: keyInput} : {kind: 'keep'};
  };

  const draft = (): ProviderDraft => ({
    ...(existing ? {id: existing.id} : {}),
    name,
    baseUrl,
    key: keyChange(),
  });

  /** Cualquier cambio invalida lo que dijo la última prueba o el último error. */
  const touched = useCallback(() => {
    setErrors({});
    setGeneral(null);
    setProbe({kind: 'idle'});
  }, []);

  const applyPreset = (preset: ProviderPreset) => {
    touched();
    setName(preset.name);
    setBaseUrl(preset.baseUrl);
    setNeedsKey(preset.needsKey);
    setHint(preset.hint ?? null);
  };

  const fail = (err: unknown) => {
    if (err instanceof DraftError) {
      setErrors({[err.field]: err.message});
    } else {
      setGeneral(messageOf(err));
    }
  };

  const runProbe = async () => {
    touched();
    setProbe({kind: 'running'});
    try {
      const models = await probeProvider(draft());
      setProbe({kind: 'ok', models: models.length});
    } catch (err) {
      if (err instanceof DraftError) {
        setProbe({kind: 'idle'});
        fail(err);
        return;
      }
      setProbe({kind: 'failed', message: messageOf(err)});
    }
  };

  const save = async () => {
    if (busy) {
      return;
    }
    touched();
    setBusy(true);
    try {
      await saveProvider(draft());
      onClose();
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  const remove = () => {
    if (!existing) {
      return;
    }
    Alert.alert(
      tr('proveedor.borrar_proveedor'),
      tr('proveedor.se_borra_con_su_clave', {nombre: existing.name}),
      [
        {text: tr('comun.cancelar'), style: 'cancel'},
        {
          text: tr('comun.borrar'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteProvider(existing.id);
              onClose();
            } catch (err) {
              setGeneral(messageOf(err));
            }
          },
        },
      ],
    );
  };

  const headerMeta = existing
    ? [hostOf(existing.baseUrl), keyState ? keyStateLabel(keyState) : null]
        .filter(Boolean)
        .join(' · ')
    : tr('proveedor.cualquier_api_compatible_con_la');

  const probeText =
    probe.kind === 'running'
      ? tr('proveedor.probando')
      : probe.kind === 'ok'
      ? probe.models === 1 ? tr('proveedor.responde_1_modelo') : tr('proveedor.responde_modelos', {n: probe.models})
      : probe.kind === 'failed'
      ? probe.message
      : null;

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <View style={s.header}>
          <View style={s.headerRow}>
            <Text style={s.title}>{existing ? tr('comun.proveedor') : tr('proveedor.nuevo_proveedor')}</Text>
            <Pressable
              testID="provider-close"
              onPress={onClose}
              hitSlop={space.unit * 3}
              style={s.action}>
              <Text style={s.actionText}>{tr('comun.cerrar')}</Text>
            </Pressable>
          </View>
          <Text style={s.headerMeta} numberOfLines={1}>
            {headerMeta}
          </Text>
        </View>

        <ScrollView
          style={s.fill}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {/* ── Atajos: solo rellenan el formulario ── */}
          {!existing && (
            <>
              <SectionLabel first>{tr('proveedor.atajos')}</SectionLabel>
              <View style={s.presets}>
                {providerPresets().map(preset => (
                  <Pressable
                    key={preset.name}
                    testID={`preset-${preset.name}`}
                    onPress={() => applyPreset(preset)}
                    hitSlop={space.unit * 2}
                    style={s.preset}>
                    <Text style={s.actionText}>{preset.name}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          {/* ── Nombre ── */}
          <SectionLabel first={Boolean(existing)}>{tr('proveedor.nombre')}</SectionLabel>
          <View style={s.field}>
            <TextInput
              testID="provider-name"
              value={name}
              onChangeText={v => {
                touched();
                setName(v);
              }}
              maxLength={MAX_PROVIDER_NAME}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="openrouter"
              placeholderTextColor={theme.text.disabled}
              selectionColor={theme.text.secondary}
              style={s.input}
            />
            {errors.name ? <Text style={s.error}>{errors.name}</Text> : null}
          </View>

          {/* ── URL base ── */}
          <SectionLabel>{tr('proveedor.url_base')}</SectionLabel>
          <View style={s.field}>
            <TextInput
              testID="provider-url"
              value={baseUrl}
              onChangeText={v => {
                touched();
                setBaseUrl(v);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://…/v1"
              placeholderTextColor={theme.text.disabled}
              selectionColor={theme.text.secondary}
              style={s.input}
            />
            {/* El error no tapa la pista: es justo cuando más hace falta. */}
            {errors.baseUrl ? (
              <Text style={s.error}>{errors.baseUrl}</Text>
            ) : null}
            <Text style={s.fieldNote}>
              {hint ?? tr('proveedor.solo_https_la_parte_que')}
            </Text>
          </View>

          {/* ── Clave ── */}
          <SectionLabel>{tr('proveedor.clave')}</SectionLabel>
          <View style={s.field}>
            <Pressable
              testID="provider-needs-key"
              onPress={() => {
                touched();
                setNeedsKey(v => !v);
              }}
              hitSlop={space.unit * 3}
              style={s.toggleRow}>
              <Text style={s.label}>{tr('proveedor.lleva_clave')}</Text>
              <Text style={needsKey ? s.value : s.valueOff}>
                {needsKey ? tr('proveedor.si') : tr('proveedor.no')}
              </Text>
            </Pressable>

            {needsKey && !showKeyInput && (
              <View style={s.toggleRow}>
                <Text style={s.rowNote}>{tr('proveedor.guardada_no_se_vuelve_a')}</Text>
                <Pressable
                  testID="provider-replace-key"
                  onPress={() => {
                    touched();
                    setReplacing(true);
                  }}
                  hitSlop={space.unit * 3}>
                  <Text style={s.actionText}>{tr('comun.reemplazar')}</Text>
                </Pressable>
              </View>
            )}

            {showKeyInput && (
              <>
                <TextInput
                  testID="provider-key"
                  value={keyInput}
                  onChangeText={v => {
                    touched();
                    setKeyInput(v);
                  }}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  importantForAutofill="no"
                  placeholder={tr('comun.pega_la_clave')}
                  placeholderTextColor={theme.text.disabled}
                  selectionColor={theme.text.secondary}
                  style={[s.input, s.keyInput]}
                />
                {errors.key ? (
                  <Text style={s.error}>{errors.key}</Text>
                ) : (
                  <Text style={s.fieldNote}>
                    {tr('proveedor.se_guarda_cifrada_con_el', {estado: existing?.hasKey && keyState && keyNeedsAttention(keyState)
                      ? `${keyStateLabel(keyState)}. `
                      : ''})}
                  </Text>
                )}
              </>
            )}

            {!needsKey && (
              <Text style={s.fieldNote}>
                {tr('proveedor.para_un_servidor_propio_que')}
              </Text>
            )}
          </View>

          {/* ── Prueba ── */}
          <Pressable
            testID="provider-probe"
            onPress={runProbe}
            disabled={probe.kind === 'running'}
            style={({pressed}) => [s.actionRow, pressed && s.pressed]}>
            <Text style={s.actionText}>{tr('proveedor.probar_conexion')}</Text>
            {probeText !== null && (
              <Text
                testID="provider-probe-result"
                style={probe.kind === 'running' ? s.live : s.probeResult}
                numberOfLines={3}>
                {probeText}
              </Text>
            )}
          </Pressable>

          {general !== null && (
            <Text testID="provider-error" style={[s.error, s.generalError]}>
              {general}
            </Text>
          )}

          <Text style={s.note}>
            {tr('proveedor.con_un_modelo_de_este')}
          </Text>
        </ScrollView>

        <View style={[s.footer, {paddingBottom: insets.bottom}]}>
          <Pressable
            testID="provider-save"
            onPress={save}
            disabled={busy}
            style={({pressed}) => [s.actionRow, pressed && s.pressed]}>
            <Text style={busy ? s.actionOff : s.saveText}>
              {busy ? tr('proveedor.guardando') : tr('comun.guardar')}
            </Text>
          </Pressable>
          {existing && (
            <Pressable
              testID="provider-delete"
              onPress={remove}
              style={({pressed}) => [s.actionRow, pressed && s.pressed]}>
              <Text style={s.actionText}>{tr('proveedor.borrar_proveedor')}</Text>
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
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
    title: {...type.headerTitle, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {...type.label, color: t.text.secondary},
    actionOff: {...type.label, color: t.text.disabled},
    headerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.header.metaTop,
    },

    section: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingBottom: metric.settings.sectionGap,
    },
    sectionFirst: {paddingTop: metric.settings.sectionTop},
    sectionNext: {paddingTop: metric.settings.sectionTopLoose},

    presets: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: metric.status.gap,
      paddingHorizontal: space.screen,
      paddingBottom: metric.settings.ctxBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    preset: {justifyContent: 'center', minHeight: space.touch},

    field: {
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.promptTop,
      paddingBottom: metric.settings.ctxBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    // Entrada como la cita del system prompt: trazo a la izquierda, sin caja.
    input: {
      ...type.body,
      color: t.text.primary,
      borderLeftWidth: hairline,
      borderLeftColor: t.border.subtle,
      paddingLeft: metric.quote,
      paddingVertical: 0,
      paddingRight: 0,
      minHeight: space.touch,
    },
    keyInput: {marginTop: metric.settings.promptMetaTop},
    fieldNote: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.settings.ctxNoteTop,
      flexShrink: 1,
    },
    // La misma nota, dentro de una fila: el margen lo pone la fila.
    rowNote: {...type.label, color: t.text.tertiary, flexShrink: 1},
    // Sin color de error en la paleta: el error se distingue por subir de tono.
    error: {
      ...type.label,
      color: t.text.primary,
      marginTop: metric.settings.ctxNoteTop,
    },
    generalError: {paddingHorizontal: space.screen},

    toggleRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      minHeight: space.touch,
      gap: metric.models.barGap,
    },
    label: {...type.body, color: t.text.primary},
    value: {...type.body, fontFamily: fontFamily.semibold, color: t.text.primary},
    valueOff: {...type.body, fontFamily: fontFamily.semibold, color: t.text.tertiary},

    actionRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: metric.models.barGap,
      paddingHorizontal: space.screen,
      paddingVertical: metric.models.actionY,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    pressed: {backgroundColor: t.bg.input},
    // La prueba en curso es estado vivo: va en text.primary.
    live: {...type.label, color: t.text.primary},
    probeResult: {...type.label, color: t.text.primary, flexShrink: 1, textAlign: 'right'},
    saveText: {...type.label, color: t.text.primary},

    note: {
      ...type.label,
      lineHeight: metric.settings.noteLineHeight,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.noteTop,
      paddingBottom: metric.listBottom,
    },
    footer: {borderTopWidth: hairline, borderTopColor: t.border.subtle},
  });
