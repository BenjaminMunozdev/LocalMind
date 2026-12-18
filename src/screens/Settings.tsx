import React, {useCallback, useEffect, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import {MAX_PROMPT_CHARS} from '../lib/prompt';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  AUTO_CTX,
  AUTO_CTX_LOW,
  DEFAULT_SETTINGS,
  type UseLlamaModel,
} from '../hooks/useLlamaModel';
import {LITERT_AUTO_CTX, LITERT_AUTO_CTX_LOW} from '../lib/engines/litert';
import {
  checkSecret,
  deleteSecret,
  saveSecret,
  type SecretState,
} from '../lib/secrets';
import {SEARCH_API_SECRET} from '../lib/search';
import {
  hostOf,
  keyNeedsAttention,
  keyStateLabel,
  keyStateOf,
  type KeyState,
} from '../lib/providers';
import {
  clampTemperature,
  CONTEXT_STEPS,
  loadProviders,
  loadSearchApi,
  MAX_PROVIDERS,
  saveSearchApi,
  TEMPERATURE_MAX,
  type SearchApi,
  type StoredProvider,
} from '../lib/storage';
import ThemePicker from '../components/ThemePicker';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  fontFamily,
  hairline,
  metric,
  space,
  type,
  type Theme,
} from '../theme';

/** Casillas de la barra de temperatura del artboard. */
const TEMP_CELLS = 18;
const STEPS: readonly number[] = CONTEXT_STEPS;

function bar(fraction: number, cells: number): [string, string] {
  const filled = Math.max(0, Math.min(cells, Math.round(fraction * cells)));
  return ['█'.repeat(filled), '█'.repeat(cells - filled)];
}

/** 4096 → «4k». La ventana siempre es múltiplo de 1024. */
function tokensLabel(tokens: number): string {
  return `${Math.round(tokens / 1024)}k`;
}

/* ─── Piezas ─── */

function SectionLabel({children, first}: {children: string; first?: boolean}) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.section, first ? s.sectionFirst : s.sectionNext]}>
      {children}
    </Text>
  );
}

/**
 * Un proveedor remoto. La fila dice adónde va y en qué estado está su clave,
 * sin mostrarla nunca: el estado se comprueba en nativo.
 */
function ProviderRow({
  provider,
  keyState,
  onPress,
}: {
  provider: StoredProvider;
  keyState: KeyState | undefined;
  onPress: () => void;
}) {
  const s = useStyles(makeStyles);
  const attention = keyState !== undefined && keyNeedsAttention(keyState);
  return (
    <Pressable
      testID={`provider-${provider.id}`}
      onPress={onPress}
      style={({pressed}) => [s.providerRow, pressed && s.pressed]}>
      <View style={s.controlRow}>
        <Text style={s.controlLabel} numberOfLines={1}>
          {provider.name}
        </Text>
        <Text style={s.actionText}>editar</Text>
      </View>
      <Text style={attention ? s.providerAttention : s.providerMeta} numberOfLines={2}>
        {hostOf(provider.baseUrl)}
        {keyState !== undefined ? ` · ${keyStateLabel(keyState)}` : ''}
      </Text>
    </Pressable>
  );
}

/* ─── Búsqueda web ─── */

/** El orden en que se recorren al tocar la fila. */
const SEARCH_CHOICES: ReadonlyArray<SearchApi | null> = [null, 'you', 'brave', 'tavily'];

const SEARCH_LABEL: Record<SearchApi, string> = {
  you: 'api de you.com',
  brave: 'api de brave',
  tavily: 'tavily',
};

const SEARCH_NOTE: Record<SearchApi, string> = {
  you:
    'con clave la búsqueda va por la API de pago de you.com y no depende del cupo gratis. da crédito gratis al registrarse, sin tarjeta',
  brave:
    'con clave la búsqueda va por la API y no depende de que la dejen pasar. brave da crédito gratis cada mes y pide tarjeta para activarlo',
  tavily:
    'con clave la búsqueda va por la API y no depende de que la dejen pasar. tavily tiene un plan gratis sin tarjeta',
};

function secretLabel(state: SecretState): string {
  switch (state) {
    case 'ok':
      return 'clave guardada · no se vuelve a mostrar';
    case 'absent':
      return 'sin clave: mientras tanto se busca sin clave';
    case 'unreadable':
      return 'clave ilegible · vuelve a introducirla';
    case 'unavailable':
      return 'sin almacén cifrado en este dispositivo';
  }
}

/**
 * Qué buscador usa [BUSCAR:…]. Sin clave va el servidor gratuito de You.com
 * y, si limita, la página de DuckDuckGo. Con una API elegida y su clave
 * guardada, va primero la API; si falla, se sigue sin clave.
 */
function SearchSection() {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const [api, setApi] = useState<SearchApi | null>(() => loadSearchApi());
  const [keyState, setKeyState] = useState<SecretState | null>(null);
  // null = sin editar; una cadena = la clave que se está escribiendo.
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setKeyState(null);
    if (api) {
      checkSecret(SEARCH_API_SECRET[api]).then(state => {
        if (!cancelled) {
          setKeyState(state);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [api]);

  const cycle = useCallback(() => {
    const next =
      SEARCH_CHOICES[(SEARCH_CHOICES.indexOf(api) + 1) % SEARCH_CHOICES.length];
    saveSearchApi(next);
    setApi(next);
    setKeyDraft(null);
    setError(null);
  }, [api]);

  const saveKey = useCallback(async () => {
    if (!api) {
      return;
    }
    const value = (keyDraft ?? '').trim();
    if (!value) {
      setError('pega la clave');
      return;
    }
    try {
      await saveSecret(SEARCH_API_SECRET[api], value);
      setKeyState('ok');
      setKeyDraft(null);
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? 'no se pudo guardar la clave');
    }
  }, [api, keyDraft]);

  const removeKey = useCallback(async () => {
    if (!api) {
      return;
    }
    try {
      await deleteSecret(SEARCH_API_SECRET[api]);
      setKeyState('absent');
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? 'no se pudo borrar la clave');
    }
  }, [api]);

  // Sin clave que sirva, el campo ya está abierto: no hay nada que mostrar
  // en su lugar. Con una guardada, se abre con "reemplazar".
  const needsKey =
    api !== null && (keyState === 'absent' || keyState === 'unreadable');
  const editing = keyDraft !== null || needsKey;

  return (
    <View style={s.ctxBlock}>
      <Pressable
        testID="search-api-toggle"
        onPress={cycle}
        hitSlop={space.unit * 3}
        style={s.controlRowCenter}>
        <Text style={s.controlLabel}>buscador</Text>
        <Text style={api ? s.value : s.valueOff} testID="search-api-value">
          {api ? SEARCH_LABEL[api] : 'sin clave'}
        </Text>
      </Pressable>

      {api === null ? (
        <Text style={s.ctxNote}>
          usa el servidor gratuito de you.com y, si limita, la página de
          duckduckgo: no pide registro, pero pueden limitar o bloquear la
          consulta. toca para usar una API con clave
        </Text>
      ) : (
        <>
          <Text style={s.ctxNote}>{SEARCH_NOTE[api]}</Text>
          {keyState !== null && (
            <View style={[s.controlRowCenter, s.keyRow]}>
              <Text style={s.keyState} testID="search-key-state">
                {secretLabel(keyState)}
              </Text>
              {keyState === 'ok' && keyDraft === null && (
                <View style={s.keyActions}>
                  <Pressable
                    testID="search-key-replace"
                    onPress={() => setKeyDraft('')}
                    hitSlop={space.unit * 3}>
                    <Text style={s.actionText}>reemplazar</Text>
                  </Pressable>
                  <Pressable
                    testID="search-key-remove"
                    onPress={removeKey}
                    hitSlop={space.unit * 3}>
                    <Text style={s.actionText}>quitar</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
          {editing && (
            <View style={s.controlRowCenter}>
              <TextInput
                testID="search-key-input"
                value={keyDraft ?? ''}
                onChangeText={setKeyDraft}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                importantForAutofill="no"
                placeholder="pega la clave"
                placeholderTextColor={theme.text.disabled}
                selectionColor={theme.text.secondary}
                style={s.keyInput}
              />
              <Pressable
                testID="search-key-save"
                onPress={saveKey}
                hitSlop={space.unit * 3}
                style={s.action}>
                <Text style={s.actionText}>guardar</Text>
              </Pressable>
            </View>
          )}
          {error !== null && (
            <Text style={s.keyError} testID="search-key-error">
              {error}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

/* ─── Pantalla ─── */

export default function Settings({
  llm,
  onClose,
  onOpenProvider,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
  /** null abre el formulario de uno nuevo. */
  onOpenProvider: (id: string | null) => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {settings, updateSettings} = llm;

  /* ── Proveedores ── */

  // La lista se lee al montar: se vuelve de editar uno a esta pantalla, que
  // se monta de nuevo. El estado de cada clave llega después, del nativo.
  const [providers] = useState<StoredProvider[]>(() => loadProviders());
  const [keyStates, setKeyStates] = useState<Record<string, KeyState>>({});
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      providers.map(async p => [p.id, await keyStateOf(p)] as const),
    ).then(entries => {
      if (!cancelled) {
        setKeyStates(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [providers]);

  // null = no se está editando el prompt; una cadena = borrador en curso.
  const [draft, setDraft] = useState<string | null>(null);
  const [sliderWidth, setSliderWidth] = useState(0);

  /* ── Temperatura ── */

  const [tempOn, tempOff] = bar(settings.temperature / TEMPERATURE_MAX, TEMP_CELLS);

  const onSliderLayout = useCallback((e: LayoutChangeEvent) => {
    setSliderWidth(e.nativeEvent.layout.width);
  }, []);

  const onSliderPress = useCallback(
    (e: GestureResponderEvent) => {
      if (sliderWidth <= 0) {
        return;
      }
      const fraction = e.nativeEvent.locationX / sliderWidth;
      updateSettings({
        temperature: clampTemperature(
          fraction * TEMPERATURE_MAX,
          settings.temperature,
        ),
      });
    },
    [sliderWidth, settings.temperature, updateSettings],
  );

  /* ── Ventana de contexto ── */

  // Sin valor guardado la ventana es automática: el techo que elige el hook
  // según la RAM, que la carga baja si la memoria libre no alcanza.
  // El automático lo decide el hook, no esta pantalla: si se duplica el
  // criterio, la nota acaba anunciando una ventana distinta de la que se carga.
  // Con un .litertlm cargado, el automático es el de LiteRT-LM.
  const litert = llm.localRuntime === 'litert';
  const autoTokens = litert
    ? llm.lowMemory
      ? LITERT_AUTO_CTX_LOW
      : LITERT_AUTO_CTX
    : llm.lowMemory
    ? AUTO_CTX_LOW
    : AUTO_CTX;
  const isAuto = settings.contextTokens === null;
  const contextTokens = settings.contextTokens ?? autoTokens;
  const stepIndex = Math.max(0, STEPS.indexOf(contextTokens));

  const stepContext = useCallback(
    (delta: number) => {
      const next = Math.min(STEPS.length - 1, Math.max(0, stepIndex + delta));
      if (STEPS[next] !== contextTokens || isAuto) {
        updateSettings({contextTokens: STEPS[next]});
      }
    },
    [stepIndex, contextTokens, isAuto, updateSettings],
  );

  /* ── System prompt ── */

  const editing = draft !== null;
  const promptText = draft ?? settings.systemPrompt;

  const togglePrompt = useCallback(() => {
    if (draft === null) {
      setDraft(settings.systemPrompt);
      return;
    }
    const next = draft.trim();
    updateSettings({
      systemPrompt: next.length > 0 ? next : DEFAULT_SETTINGS.systemPrompt,
    });
    setDraft(null);
  }, [draft, settings.systemPrompt, updateSettings]);

  const headerMeta = llm.modelName
    ? `aplican a ${llm.modelName}`
    : 'sin modelo cargado · se aplican al cargar uno';

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>ajustes</Text>
          <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
            <Text style={s.actionText}>cerrar</Text>
          </Pressable>
        </View>
        <Text style={s.headerMeta} numberOfLines={1}>
          {headerMeta}
        </Text>
      </View>

      <ScrollView style={s.fill} showsVerticalScrollIndicator={false}>
        <SectionLabel first>APARIENCIA</SectionLabel>
        <ThemePicker />
        <SectionLabel>GENERACIÓN</SectionLabel>

        {/* ── Temperatura ── */}
        <View style={s.tempBlock}>
          <View style={s.controlRow}>
            <Text style={s.controlLabel}>temperatura</Text>
            <Text style={s.value} testID="temp-value">
              {settings.temperature.toFixed(2)}
            </Text>
          </View>
          <Pressable
            testID="temp-slider"
            onPress={onSliderPress}
            onLayout={onSliderLayout}
            hitSlop={metric.settings.sliderHitSlop}
            style={s.slider}>
            <Text style={s.sliderText}>
              <Text style={s.sliderOn}>{tempOn}</Text>
              <Text style={s.sliderOff}>{tempOff}</Text>
            </Text>
          </Pressable>
          <View style={s.rangeRow}>
            <Text style={s.meta}>0.0 determinista</Text>
            <Text style={s.meta}>2.0 caótico</Text>
          </View>
          {litert && (
            <Text testID="litert-temp-note" style={s.ctxNote}>
              con LiteRT va en la conversación del motor: cambiarla la rehace, y
              el siguiente mensaje vuelve a procesar el historial
            </Text>
          )}
        </View>

        {/*
          Estos tres son de los motores locales (llama.rn y LiteRT-LM): con un
          modelo remoto no hay nada a lo que aplicarlos. Se pueden tocar
          igual, y se usan al volver a cargar un modelo local.
        */}
        <SectionLabel>MOTOR LOCAL · .GGUF · .LITERTLM</SectionLabel>
        {llm.activeModel?.kind === 'remote' && (
          <Text testID="local-only-note" style={s.localNote}>
            no aplican al modelo activo, que es remoto. se usan al cargar un
            modelo local
          </Text>
        )}

        {/* ── Ventana de contexto ── */}
        <View style={s.ctxBlock}>
          <View style={s.controlRowCenter}>
            <Text style={s.controlLabel}>ventana de contexto</Text>
            <View style={s.stepper}>
              <Pressable
                testID="ctx-down"
                onPress={() => stepContext(-1)}
                hitSlop={space.unit * 3}>
                <Text style={s.step}>−</Text>
              </Pressable>
              <Text style={s.stepValue} testID="ctx-value">
                {tokensLabel(contextTokens)}
              </Text>
              <Pressable
                testID="ctx-up"
                onPress={() => stepContext(1)}
                hitSlop={space.unit * 3}>
                <Text style={s.step}>+</Text>
              </Pressable>
            </View>
          </View>
          {litert ? (
            <Text testID="litert-ctx-note" style={s.ctxNote}>
              {contextTokens} tokens{isAuto ? ' · automático' : ''} · LiteRT la
              reserva entera al cargar: no se ajusta a la memoria libre, y si
              se llena la respuesta se corta y lo dice · se aplica al cargar el
              modelo
            </Text>
          ) : (
            <Text style={s.ctxNote}>
              {isAuto ? 'hasta ' : ''}
              {contextTokens} tokens
              {isAuto ? ' · automático: baja si falta memoria libre' : ''} · se
              aplica al cargar el modelo
            </Text>
          )}
        </View>

        {/* ── Razonamiento ── */}
        <View style={s.ctxBlock}>
          <Pressable
            testID="thinking-toggle"
            onPress={() =>
              updateSettings({enableThinking: !settings.enableThinking})
            }
            hitSlop={space.unit * 3}
            style={s.controlRowCenter}>
            <Text style={s.controlLabel}>razonamiento</Text>
            <Text style={settings.enableThinking ? s.value : s.valueOff}>
              {settings.enableThinking ? 'activo' : 'desactivado'}
            </Text>
          </Pressable>
          <Text style={s.ctxNote}>
            {litert
              ? 'se le pide al modelo; si no sabe razonar, no cambia nada. lo que razone sale aparte, plegado, y no vuelve al contexto'
              : llm.usingJinja
              ? 'se pide en la plantilla del modelo. lo que el modelo razone igualmente sale aparte, plegado, y no vuelve al contexto'
              : 'este modelo no trae plantilla propia: no se puede pedir que deje de razonar, solo separarlo cuando aparezca'}
          </Text>
        </View>

        {/* ── Proceso en segundo plano ── */}
        <View style={s.ctxBlock}>
          <Pressable
            testID="keepalive-toggle"
            onPress={() => updateSettings({keepAlive: !settings.keepAlive})}
            hitSlop={space.unit * 3}
            style={s.controlRowCenter}>
            <Text style={s.controlLabel}>mantener vivo en segundo plano</Text>
            <Text style={settings.keepAlive ? s.value : s.valueOff}>
              {settings.keepAlive ? 'activo' : 'desactivado'}
            </Text>
          </Pressable>
          <Text style={s.ctxNote}>
            {settings.keepAlive
              ? 'una notificación fija sostiene el proceso con el modelo en memoria, y la generación sigue con la pantalla apagada'
              : 'bloquear la pantalla cuenta como salir: se detiene la generación y se libera el modelo, y al volver se recarga. sin notificación y sin gasto en segundo plano'}
          </Text>
        </View>

        {/* ── System prompt ── */}
        <SectionLabel>SYSTEM PROMPT</SectionLabel>
        <View style={s.promptBlock}>
          {editing ? (
            <TextInput
              testID="prompt-input"
              style={[s.quote, s.quoteEditing]}
              value={promptText}
              onChangeText={setDraft}
              maxLength={MAX_PROMPT_CHARS}
              multiline
              autoFocus
              selectionColor={theme.text.secondary}
              textAlignVertical="top"
            />
          ) : (
            <Text style={s.quote}>{promptText}</Text>
          )}
          <View style={s.promptMeta}>
            <Text style={s.meta}>
              {promptText.length} / {MAX_PROMPT_CHARS} car.
            </Text>
            <Pressable
              testID="prompt-edit"
              onPress={togglePrompt}
              hitSlop={space.unit * 3}
              style={s.action}>
              <Text style={s.actionText}>{editing ? 'listo' : 'editar'}</Text>
            </Pressable>
          </View>
        </View>

        {/* ── Búsqueda web ── */}
        <SectionLabel>BÚSQUEDA WEB</SectionLabel>
        <SearchSection />

        {/* ── Proveedores remotos ── */}
        <SectionLabel>PROVEEDORES</SectionLabel>
        {providers.length === 0 ? (
          <Text style={s.providerEmpty}>
            ninguno todavía. cualquier API compatible con la de OpenAI:
            openrouter, groq, gemini o un ollama propio
          </Text>
        ) : (
          providers.map(p => (
            <ProviderRow
              key={p.id}
              provider={p}
              keyState={keyStates[p.id]}
              onPress={() => onOpenProvider(p.id)}
            />
          ))
        )}
        {providers.length < MAX_PROVIDERS && (
          <Pressable
            testID="add-provider"
            onPress={() => onOpenProvider(null)}
            style={({pressed}) => [s.addProvider, pressed && s.pressed]}>
            <Text style={s.actionText}>+ añadir proveedor</Text>
            <Text style={s.meta}>compatible con OpenAI</Text>
          </Pressable>
        )}

        <Text style={[s.note, {paddingBottom: insets.bottom + metric.listBottom}]}>
          Un modelo local (.gguf o .litertlm) corre en el teléfono: lo que
          escribas no sale de él, salvo las búsquedas web que pida el modelo. Con un modelo
          remoto, cada mensaje viaja a su proveedor junto con toda la
          conversación. Las claves de API se guardan cifradas con el Keystore;
          las conversaciones, en disco local y sin cifrar.
        </Text>
      </ScrollView>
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

    controlRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
    },
    controlRowCenter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    controlLabel: {...type.body, color: t.text.primary},
    meta: {...type.label, color: t.text.tertiary},

    tempBlock: {
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.tempTop,
      paddingBottom: metric.settings.tempBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    // Valor editable: va en text.primary.
    value: {
      ...type.body,
      fontFamily: fontFamily.semibold,
      color: t.text.primary,
    },
    slider: {
      marginTop: metric.settings.sliderTop,
      paddingVertical: metric.settings.sliderPadY,
    },
    sliderText: {
      ...type.body,
      lineHeight: metric.settings.sliderLineHeight,
      letterSpacing: metric.settings.sliderTracking,
    },
    sliderOn: {color: t.text.primary},
    sliderOff: {color: t.border.subtle},
    rangeRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: metric.settings.rangeTop,
    },

    ctxBlock: {
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.ctxTop,
      paddingBottom: metric.settings.ctxBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    stepper: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: metric.settings.stepGap,
    },
    step: {
      // El artboard pide 17px con peso normal: la escala solo tiene 17 en
      // `lead`, que es 600. Se toman sus métricas con la familia regular.
      ...type.headerTitle,
      fontFamily: fontFamily.regular,
      color: t.text.secondary,
      width: metric.settings.stepWidth,
      textAlign: 'center',
    },
    stepValue: {
      ...type.body,
      fontFamily: fontFamily.semibold,
      color: t.text.primary,
      minWidth: metric.settings.valueWidth,
      textAlign: 'right',
    },
    valueOff: {
      ...type.body,
      fontFamily: fontFamily.semibold,
      color: t.text.tertiary,
    },
    ctxNote: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.settings.ctxNoteTop,
    },

    promptBlock: {
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.promptTop,
      paddingBottom: metric.settings.promptBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    quote: {
      ...type.secondary,
      color: t.text.primary,
      borderLeftWidth: hairline,
      borderLeftColor: t.border.subtle,
      paddingLeft: metric.quote,
      // El TextInput trae relleno propio en Android; se anula para que la cita
      // caiga sobre el mismo trazo esté o no en edición.
      paddingVertical: 0,
      paddingRight: 0,
    },
    quoteEditing: {borderLeftColor: t.text.primary},
    promptMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginTop: metric.settings.promptMetaTop,
    },

    keyRow: {marginTop: metric.settings.promptMetaTop},
    keyState: {...type.label, color: t.text.tertiary, flexShrink: 1},
    keyActions: {flexDirection: 'row', gap: metric.settings.stepGap},
    keyInput: {
      ...type.body,
      flex: 1,
      color: t.text.primary,
      borderLeftWidth: hairline,
      borderLeftColor: t.text.primary,
      paddingLeft: metric.quote,
      paddingVertical: 0,
      paddingRight: 0,
      minHeight: space.touch,
      marginTop: metric.settings.promptMetaTop,
    },
    // Sin color de error en la paleta: el error se distingue por subir de tono.
    keyError: {
      ...type.label,
      color: t.text.primary,
      marginTop: metric.settings.ctxNoteTop,
    },

    localNote: {
      ...type.label,
      color: t.text.primary,
      paddingHorizontal: space.screen,
      paddingBottom: metric.settings.sectionGap,
    },

    /* Proveedores: filas como las del selector de modelos. */
    providerRow: {
      paddingHorizontal: space.screen,
      paddingTop: metric.models.rowTop,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    pressed: {backgroundColor: t.bg.input},
    providerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.models.metaTop,
    },
    // Sin color de error en la paleta y con el acento reservado al estado vivo,
    // una clave que hay que volver a poner se distingue por subir de tono.
    providerAttention: {
      ...type.label,
      color: t.text.primary,
      marginTop: metric.models.metaTop,
    },
    providerEmpty: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.promptTop,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    addProvider: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.screen,
      paddingVertical: metric.models.actionY,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },

    note: {
      ...type.label,
      lineHeight: metric.settings.noteLineHeight,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.noteTop,
    },
  });
