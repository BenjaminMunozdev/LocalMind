import React, {useCallback, useEffect, useState} from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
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
import {HF_TOKEN_SECRET, HF_TOKENS_PAGE} from '../lib/models';
import {
  displayModelId,
  hostOf,
  keyNeedsAttention,
  keyStateLabel,
  keyStateOf,
  type KeyState,
} from '../lib/providers';
import {
  clampTemperature,
  CONTEXT_STEPS,
  DECOR_OPACITY,
  MAX_DECORATIONS,
  WALLPAPER_VEIL,
  loadFallbacks,
  loadFavorites,
  loadProvider,
  loadProviders,
  loadSearchApi,
  loadShareToNew,
  saveShareToNew,
  MAX_FALLBACKS,
  setFallback,
  type FavoriteModel,
  MAX_PROVIDERS,
  saveSearchApi,
  TEMPERATURE_MAX,
  type SearchApi,
  type StoredProvider,
} from '../lib/storage';
import Icon from '../components/Icon';
import Slider from '../components/Slider';
import ThemePicker from '../components/ThemePicker';
import {useAppearance} from '../hooks/useAppearance';
import {imageUri} from '../lib/images';
import Toggle from '../components/Toggle';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  fontFamily,
  hairline,
  icon,
  layout,
  radius,
  space,
  type,
  type Theme,
} from '../theme';

const STEPS: readonly number[] = CONTEXT_STEPS;
/** Paso del lector de pantalla en el deslizador. */
const TEMP_STEP = 0.1;

/** 4096 → «4k». La ventana siempre es múltiplo de 1024. */
function tokensLabel(tokens: number): string {
  return `${Math.round(tokens / 1024)}k`;
}

/* ─── Piezas ─── */

/** Una sección: la etiqueta encima y lo demás debajo, casi siempre una tarjeta. */
function Section({label, children}: {label: string; children: React.ReactNode}) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.section}>
      <Text style={s.sectionLabel}>{label}</Text>
      {children}
    </View>
  );
}

/** Fila con interruptor: se toca entera, y la ayuda va bajo el nombre. */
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
      style={({pressed}) => [
        s.row,
        s.switchRow,
        divider && s.rowDivider,
        pressed && s.pressed,
      ]}>
      <View style={s.switchText}>
        <Text style={s.controlLabel}>{label}</Text>
        <Text style={s.help}>{help}</Text>
      </View>
      <Toggle on={on} />
    </Pressable>
  );
}

/**
 * Temperatura. El arrastre se guarda aquí mientras dura, para que cada
 * movimiento repinte esta fila y no la pantalla entera; el ajuste se fija al
 * soltar.
 */
function TemperatureRow({
  value,
  onCommit,
  note,
}: {
  value: number;
  onCommit: (temperature: number) => void;
  note: string | null;
}) {
  const s = useStyles(makeStyles);
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const toTemperature = (f: number) => clampTemperature(f * TEMPERATURE_MAX, value);
  return (
    <View style={[s.row, s.tempRow, s.rowDivider]}>
      <View style={s.controlRow}>
        <Text style={s.controlLabel}>temperatura</Text>
        <Text style={s.value} testID="temp-value">
          {shown.toFixed(2)}
        </Text>
      </View>
      <Slider
        testID="temp-slider"
        fraction={shown / TEMPERATURE_MAX}
        onChange={f => setDraft(toTemperature(f))}
        onCommit={f => {
          setDraft(null);
          onCommit(toTemperature(f));
        }}
        onCancel={() => setDraft(null)}
        onStep={d => onCommit(clampTemperature(value + d * TEMP_STEP, value))}
        accessibilityLabel="temperatura"
        accessibilityValueText={shown.toFixed(1)}
      />
      <View style={s.rangeRow}>
        <Text style={s.meta}>determinista</Text>
        <Text style={s.meta}>caótico</Text>
      </View>
      {note !== null && (
        <Text testID="litert-temp-note" style={s.help}>
          {note}
        </Text>
      )}
    </View>
  );
}

/** «40 %»: así se leen la opacidad y el velo. */
function percent(fraction: number): string {
  return `${Math.round(fraction * 100)} %`;
}

/**
 * Un deslizador de porcentaje (opacidad, velo). Como la temperatura, el
 * arrastre se guarda aquí y el valor se fija al soltar.
 */
function LevelRow({
  testID,
  label,
  value,
  range,
  ends,
  onCommit,
}: {
  testID: string;
  label: string;
  value: number;
  range: {min: number; max: number};
  ends: [string, string];
  onCommit: (level: number) => void;
}) {
  const s = useStyles(makeStyles);
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const {min, max} = range;
  const toLevel = (f: number) => Math.round((min + f * (max - min)) * 20) / 20;
  return (
    <View style={s.tempRow}>
      <View style={s.controlRow}>
        <Text style={s.controlLabel}>{label}</Text>
        <Text style={s.value} testID={`${testID}-value`}>
          {percent(shown)}
        </Text>
      </View>
      <Slider
        testID={`${testID}-slider`}
        fraction={(shown - min) / (max - min)}
        onChange={f => setDraft(toLevel(f))}
        onCommit={f => {
          setDraft(null);
          onCommit(toLevel(f));
        }}
        onCancel={() => setDraft(null)}
        onStep={d => onCommit(value + d * 0.05)}
        accessibilityLabel={label}
        accessibilityValueText={percent(shown)}
      />
      <View style={s.rangeRow}>
        <Text style={s.meta}>{ends[0]}</Text>
        <Text style={s.meta}>{ends[1]}</Text>
      </View>
    </View>
  );
}

/** Miniatura de una imagen elegida. */
function Thumb({path, fit, testID}: {path: string; fit: 'contain' | 'cover'; testID: string}) {
  const s = useStyles(makeStyles);
  return (
    <Image
      testID={testID}
      source={{uri: imageUri(path)}}
      style={s.thumb}
      resizeMode={fit}
      resizeMethod="resize"
    />
  );
}

/** Botón secundario con borde: «quitar», «acomodar en el chat». */
function SecondaryButton({
  testID,
  label,
  accessibilityLabel,
  onPress,
}: {
  testID: string;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({pressed}) => [s.secondary, pressed && s.pressed]}>
      <Text style={s.secondaryText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Decoraciones: hasta ocho PNG o WebP transparentes detrás de los mensajes,
 * cada una con su opacidad. Dónde van y su tamaño se acomodan en el chat.
 */
function DecorationsCard({onArrange}: {onArrange: () => void}) {
  const s = useStyles(makeStyles);
  const {appearance, addDecoration, removeDecoration, setDecorOpacity} = useAppearance();
  const list = appearance.decor;
  return (
    <View style={s.card}>
      <View style={[s.row, s.switchText, s.rowDivider]}>
        <View style={s.controlRow}>
          <Text style={s.controlLabel}>decoraciones</Text>
          <Text style={s.meta} testID="decor-count">
            {`${list.length}/${MAX_DECORATIONS}`}
          </Text>
        </View>
        <Text style={s.help}>
          png o webp con fondo transparente, detrás de los mensajes. dónde van y
          su tamaño se acomodan en el chat
        </Text>
      </View>
      {list.map((d, i) => (
        <View key={d.id} testID={`decor-row-${i}`} style={[s.row, s.tempRow, s.rowDivider]}>
          <View style={s.controlRowCenter}>
            <Thumb path={d.path} fit="contain" testID={`decor-thumb-${i}`} />
            <Text style={[s.controlLabel, s.grow]}>{`decoración ${i + 1}`}</Text>
            <SecondaryButton
              testID={`decor-remove-${i}`}
              label="quitar"
              accessibilityLabel={`quitar decoración ${i + 1}`}
              onPress={() => removeDecoration(d.id)}
            />
          </View>
          <LevelRow
            testID={`decor-opacity-${i}`}
            label="opacidad"
            value={d.opacity}
            range={DECOR_OPACITY}
            ends={['tenue', 'sólida']}
            onCommit={level => setDecorOpacity(d.id, level)}
          />
        </View>
      ))}
      <View style={[s.row, s.imageActions]}>
        {list.length < MAX_DECORATIONS ? (
          <Pressable
            testID="decor-add"
            onPress={addDecoration}
            accessibilityRole="button"
            style={({pressed}) => [s.primary, pressed && s.primaryPressed]}>
            <Text style={s.primaryText}>+ añadir decoración</Text>
          </Pressable>
        ) : null}
        {list.length ? (
          <SecondaryButton testID="decor-arrange" label="acomodar en el chat" onPress={onArrange} />
        ) : null}
      </View>
    </View>
  );
}

/** Fondo a pantalla completa de la conversación, con su velo. */
function WallpaperCard() {
  const s = useStyles(makeStyles);
  const {appearance, chooseWallpaper, removeWallpaper, setVeil} = useAppearance();
  const wallpaper = appearance.wallpaper;
  return (
    <View style={s.card}>
      <View style={[s.row, s.tempRow]}>
        <View style={s.controlRowCenter}>
          <View style={s.switchText}>
            <Text style={s.controlLabel}>fondo</Text>
            <Text style={s.help}>una imagen a pantalla completa detrás de la conversación</Text>
          </View>
          {wallpaper ? <Thumb path={wallpaper.path} fit="cover" testID="wallpaper-thumb" /> : null}
        </View>
        <View style={s.imageActions}>
          <Pressable
            testID="wallpaper-choose"
            onPress={chooseWallpaper}
            accessibilityRole="button"
            accessibilityLabel={wallpaper ? 'cambiar fondo' : 'elegir fondo'}
            style={({pressed}) => [s.primary, pressed && s.primaryPressed]}>
            <Text style={s.primaryText}>{wallpaper ? 'cambiar' : 'elegir imagen'}</Text>
          </Pressable>
          {wallpaper ? (
            <SecondaryButton
              testID="wallpaper-remove"
              label="quitar"
              accessibilityLabel="quitar fondo"
              onPress={removeWallpaper}
            />
          ) : null}
        </View>
        {wallpaper ? (
          <LevelRow
            testID="wallpaper-veil"
            label="velo"
            value={wallpaper.veil}
            range={WALLPAPER_VEIL}
            ends={['imagen nítida', 'casi el tema']}
            onCommit={setVeil}
          />
        ) : null}
      </View>
    </View>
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
      style={({pressed}) => [s.row, s.providerRow, s.rowDivider, pressed && s.pressed]}>
      <View style={s.controlRow}>
        <Text style={s.controlLabel} numberOfLines={1}>
          {provider.name}
        </Text>
        <Text style={s.actionText}>editar</Text>
      </View>
      <Text style={attention ? s.providerAttention : s.help} numberOfLines={2}>
        {hostOf(provider.baseUrl)}
        {keyState !== undefined ? ` · ${keyStateLabel(keyState)}` : ''}
      </Text>
    </Pressable>
  );
}

/* ─── Respaldo ─── */

function modelLabel(m: FavoriteModel): string {
  return `${loadProvider(m.providerId)?.name ?? '?'} · ${displayModelId(m.modelId)}`;
}

const sameModel = (a: FavoriteModel) => (b: FavoriteModel) =>
  a.providerId === b.providerId && a.modelId === b.modelId;

/**
 * La cadena de respaldo: remotos que siguen la respuesta si el elegido falla
 * antes de escribir. Se eligen entre los favoritos y se prueban en el orden
 * en que se agregaron.
 */
function FallbackSection() {
  const s = useStyles(makeStyles);
  const [chain, setChain] = useState<FavoriteModel[]>(() => loadFallbacks());
  const candidates = loadFavorites().filter(f => !chain.some(sameModel(f)));
  const toggle = (m: FavoriteModel, on: boolean) => {
    setFallback(m.providerId, m.modelId, on);
    setChain(loadFallbacks());
  };
  return (
    <View style={s.card}>
      <View style={[s.cardPad, s.rowDivider]}>
        <Text style={s.help}>
          si el modelo remoto falla antes de responder (sin saldo, límite de
          peticiones, servidor caído, sin red o clave inválida), la respuesta
          sigue con estos, en orden. vale solo para ese mensaje
        </Text>
      </View>
      {chain.map((m, i) => (
        <View key={`${m.providerId}/${m.modelId}`} style={[s.row, s.rowDivider]}>
          <View style={s.controlRow}>
            <Text style={[s.controlLabel, s.shrink]} numberOfLines={1}>
              {`${i + 1}. ${modelLabel(m)}`}
            </Text>
            <Pressable
              testID={`fallback-remove-${i}`}
              onPress={() => toggle(m, false)}
              accessibilityRole="button"
              hitSlop={space.unit * 3}>
              <Text style={s.actionText}>quitar</Text>
            </Pressable>
          </View>
        </View>
      ))}
      {chain.length < MAX_FALLBACKS &&
        candidates.map(m => (
          <Pressable
            key={`${m.providerId}/${m.modelId}`}
            testID={`fallback-add-${m.providerId}/${m.modelId}`}
            onPress={() => toggle(m, true)}
            accessibilityRole="button"
            style={({pressed}) => [s.row, s.rowDivider, pressed && s.pressed]}>
            <Text style={s.actionText} numberOfLines={1}>
              {`+ ${modelLabel(m)}`}
            </Text>
          </Pressable>
        ))}
      {chain.length === 0 && candidates.length === 0 && (
        <View style={s.cardPad}>
          <Text style={s.providerEmpty}>
            marca modelos remotos como favoritos en el selector para elegirlos aquí
          </Text>
        </View>
      )}
    </View>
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
    <View style={s.card}>
      <Pressable
        testID="search-api-toggle"
        onPress={cycle}
        accessibilityRole="button"
        accessibilityLabel={`buscador: ${api ? SEARCH_LABEL[api] : 'sin clave'}`}
        style={({pressed}) => [s.row, s.searchRow, pressed && s.pressed]}>
        <View style={s.switchText}>
          <Text style={s.controlLabel}>buscador</Text>
          <Text style={s.help}>
            {api === null
              ? 'you.com gratis y, si limita, duckduckgo. sin registro, pero pueden limitar la consulta'
              : SEARCH_NOTE[api]}
          </Text>
        </View>
        <Text style={s.searchValue} testID="search-api-value">
          {api ? SEARCH_LABEL[api] : 'sin clave'}
        </Text>
        <Icon name="chevronRight" size={icon.inline} tint={theme.text.tertiary} />
      </Pressable>

      {api !== null && (keyState !== null || editing || error !== null) && (
        <View style={[s.row, s.keyBlock]}>
          {keyState !== null && (
            <View style={s.controlRowCenter}>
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
                accessibilityRole="button"
                style={s.editPill}>
                <Text style={s.editText}>guardar</Text>
              </Pressable>
            </View>
          )}
          {error !== null && (
            <Text style={s.keyError} testID="search-key-error">
              {error}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * El token de lectura de Hugging Face, para bajar modelos que piden aceptar
 * su licencia. Va al Keystore como las demás claves; los modelos libres se
 * bajan sin él.
 */
function HfTokenSection() {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const [state, setState] = useState<SecretState | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    checkSecret(HF_TOKEN_SECRET).then(st => !cancelled && setState(st));
    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(async () => {
    const value = (draft ?? '').trim();
    if (!value) {
      setError('pega el token');
      return;
    }
    try {
      await saveSecret(HF_TOKEN_SECRET, value);
      setState('ok');
      setDraft(null);
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? 'no se pudo guardar el token');
    }
  }, [draft]);

  const remove = useCallback(async () => {
    try {
      await deleteSecret(HF_TOKEN_SECRET);
      setState('absent');
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? 'no se pudo borrar el token');
    }
  }, []);

  const editing = draft !== null || state === 'absent' || state === 'unreadable';

  return (
    <View style={s.card}>
      <Pressable
        testID="hf-token-create"
        onPress={() => Linking.openURL(HF_TOKENS_PAGE)}
        accessibilityRole="button"
        style={({pressed}) => [s.row, pressed && s.pressed]}>
        <View style={s.controlRow}>
          <Text style={s.controlLabel}>token de lectura</Text>
          <Text style={s.actionText}>crear token</Text>
        </View>
        <Text style={s.help}>
          solo para modelos que piden aceptar su licencia. inicia sesión en hugging
          face, crea un token de tipo «read» y pégalo aquí
        </Text>
      </Pressable>
      {(state !== null || error !== null) && (
        <View style={[s.row, s.keyBlock]}>
          {state !== null && (
            <View style={s.controlRowCenter}>
              <Text style={s.keyState} testID="hf-token-state">
                {state === 'ok'
                  ? 'token guardado · no se vuelve a mostrar'
                  : state === 'absent'
                  ? 'sin token'
                  : secretLabel(state)}
              </Text>
              {state === 'ok' && draft === null && (
                <View style={s.keyActions}>
                  <Pressable testID="hf-token-replace" onPress={() => setDraft('')} hitSlop={space.unit * 3}>
                    <Text style={s.actionText}>reemplazar</Text>
                  </Pressable>
                  <Pressable testID="hf-token-remove" onPress={remove} hitSlop={space.unit * 3}>
                    <Text style={s.actionText}>quitar</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
          {editing && state !== 'unavailable' && (
            <View style={s.controlRowCenter}>
              <TextInput
                testID="hf-token-input"
                value={draft ?? ''}
                onChangeText={setDraft}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                importantForAutofill="no"
                placeholder="hf_…"
                placeholderTextColor={theme.text.disabled}
                selectionColor={theme.text.secondary}
                style={s.keyInput}
              />
              <Pressable testID="hf-token-save" onPress={save} accessibilityRole="button" style={s.editPill}>
                <Text style={s.editText}>guardar</Text>
              </Pressable>
            </View>
          )}
          {error !== null && (
            <Text style={s.keyError} testID="hf-token-error">
              {error}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/* ─── Pantalla ─── */

export default function Settings({
  llm,
  onClose,
  onOpenProvider,
  onArrangeDecor = () => {},
  onOpenLog = () => {},
  onOpenMemory = () => {},
}: {
  llm: UseLlamaModel;
  onClose: () => void;
  /** null abre el formulario de uno nuevo. */
  onOpenProvider: (id: string | null) => void;
  /** Lleva al chat a acomodar las decoraciones. */
  onArrangeDecor?: () => void;
  /** Abre el registro de lo que hizo la app. */
  onOpenLog?: () => void;
  /** Abre la memoria del usuario. */
  onOpenMemory?: () => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const {settings, updateSettings} = llm;

  /* ── Proveedores ── */

  // La lista se lee al montar: se vuelve de editar uno a esta pantalla, que
  // se monta de nuevo. El estado de cada clave llega después, del nativo.
  const [providers] = useState<StoredProvider[]>(() => loadProviders());
  const [shareToNew, setShareToNew] = useState(() => loadShareToNew());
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

  const thinkingHelp = litert
    ? 'se le pide al modelo; si no sabe razonar, no cambia nada. lo que razone sale plegado y no vuelve al contexto'
    : llm.usingJinja
    ? 'se pide en la plantilla del modelo. lo que razone sale plegado y no vuelve al contexto'
    : 'este modelo no trae plantilla propia: no se puede pedir que deje de razonar, solo separarlo cuando aparezca';

  const keepAliveHelp = settings.keepAlive
    ? 'una notificación fija sostiene el modelo en memoria y la generación sigue con la pantalla apagada'
    : 'bloquear la pantalla cuenta como salir: se detiene la generación, se libera el modelo y al volver se recarga. sin notificación ni gasto en segundo plano';

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>ajustes</Text>
          <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
            <Text style={s.closeText}>cerrar</Text>
          </Pressable>
        </View>
        <View style={s.headerPill}>
          <View style={[s.dot, !llm.modelName && s.dotOff]} />
          <Text style={s.headerPillText} numberOfLines={1}>
            {headerMeta}
          </Text>
        </View>
      </View>

      {/* Con la app a pantalla completa, Android ya no achica la ventana al
          abrir el teclado: sin esto tapaba los campos de abajo (el token). */}
      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <ScrollView
          style={s.fill}
          contentContainerStyle={[
            s.content,
            {paddingBottom: insets.bottom + layout.settingsUi.bottom},
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <Section label="APARIENCIA">
            <View style={[s.card, s.themeCard]}>
              <ThemePicker />
            </View>
            {/* Las mismas para todos los temas. */}
            <DecorationsCard onArrange={onArrangeDecor} />
            <WallpaperCard />
          </Section>

          <Section label="GENERACIÓN">
            <View style={s.card}>
              <TemperatureRow
                value={settings.temperature}
                onCommit={temperature => updateSettings({temperature})}
                note={
                  litert
                    ? 'con LiteRT, cambiarla rehace la conversación del motor y el siguiente mensaje vuelve a procesar el historial'
                    : null
                }
              />
              <SwitchRow
                testID="thinking-toggle"
                label="razonamiento"
                help={thinkingHelp}
                on={settings.enableThinking}
                onToggle={() =>
                  updateSettings({enableThinking: !settings.enableThinking})
                }
              />
            </View>
          </Section>

          {/*
            Estos dos son de los motores locales (llama.rn y LiteRT-LM): con un
            modelo remoto no hay nada a lo que aplicarlos. Se pueden tocar
            igual, y se usan al volver a cargar un modelo local.
          */}
          <Section label="MOTOR LOCAL · .GGUF · .LITERTLM">
            {llm.activeModel?.kind === 'remote' && (
              <Text testID="local-only-note" style={s.localNote}>
                no aplican al modelo activo, que es remoto. se usan al cargar un
                modelo local
              </Text>
            )}
            <View style={s.card}>
              <View style={[s.row, s.ctxRow, s.rowDivider]}>
                <View style={s.controlRowCenter}>
                  <Text style={s.controlLabel}>ventana de contexto</Text>
                  <View style={s.stepper}>
                    <Pressable
                      testID="ctx-down"
                      onPress={() => stepContext(-1)}
                      accessibilityRole="button"
                      accessibilityLabel="reducir la ventana"
                      style={s.stepButton}>
                      <Text style={s.step}>−</Text>
                    </Pressable>
                    <Text style={s.stepValue} testID="ctx-value">
                      {tokensLabel(contextTokens)}
                    </Text>
                    <Pressable
                      testID="ctx-up"
                      onPress={() => stepContext(1)}
                      accessibilityRole="button"
                      accessibilityLabel="aumentar la ventana"
                      style={s.stepButton}>
                      <Text style={s.step}>+</Text>
                    </Pressable>
                  </View>
                </View>
                {litert ? (
                  <Text testID="litert-ctx-note" style={s.help}>
                    {contextTokens} tokens{isAuto ? ' · automático' : ''} · LiteRT
                    la reserva entera al cargar y no se ajusta a la memoria libre;
                    si se llena, la respuesta se corta y lo dice · se aplica al
                    cargar el modelo
                  </Text>
                ) : (
                  <Text style={s.help}>
                    {isAuto ? 'hasta ' : ''}
                    {contextTokens} tokens
                    {isAuto ? ' · automático: baja si falta memoria libre' : ''} ·
                    se aplica al cargar el modelo
                  </Text>
                )}
              </View>
              <SwitchRow
                testID="keepalive-toggle"
                label="mantener vivo en segundo plano"
                help={keepAliveHelp}
                on={settings.keepAlive}
                onToggle={() => updateSettings({keepAlive: !settings.keepAlive})}
              />
            </View>
          </Section>

          <Section label="SYSTEM PROMPT">
            <View style={[s.card, s.cardPad, s.promptCard]}>
              {editing ? (
                <TextInput
                  testID="prompt-input"
                  style={s.promptInput}
                  value={promptText}
                  onChangeText={setDraft}
                  maxLength={MAX_PROMPT_CHARS}
                  multiline
                  autoFocus
                  selectionColor={theme.text.secondary}
                  textAlignVertical="top"
                />
              ) : (
                <Text style={s.prompt} numberOfLines={3}>
                  {promptText}
                </Text>
              )}
              <View style={s.controlRowCenter}>
                <Text style={s.meta}>
                  {promptText.length} / {MAX_PROMPT_CHARS} car.
                </Text>
                <Pressable
                  testID="prompt-edit"
                  onPress={togglePrompt}
                  accessibilityRole="button"
                  style={s.editPill}>
                  <Text style={s.editText}>{editing ? 'listo' : 'editar'}</Text>
                </Pressable>
              </View>
            </View>
          </Section>

          <Section label="MEMORIA">
            <View style={s.card}>
              <Pressable
                testID="open-memory"
                onPress={onOpenMemory}
                accessibilityRole="button"
                style={({pressed}) => [s.row, pressed && s.pressed]}>
                <View style={s.controlRow}>
                  <Text style={s.controlLabel}>lo que los modelos saben de ti</Text>
                  <Text style={s.actionText}>ver</Text>
                </View>
                <Text style={s.help}>
                  datos que reciben en cada conversación. puedes editarlos y borrarlos
                </Text>
              </Pressable>
            </View>
          </Section>

          <Section label="BÚSQUEDA WEB">
            <SearchSection />
          </Section>

          <Section label="HUGGING FACE">
            <HfTokenSection />
          </Section>

          <Section label="PROVEEDORES">
            <View style={s.card}>
              {providers.map(p => (
                <ProviderRow
                  key={p.id}
                  provider={p}
                  keyState={keyStates[p.id]}
                  onPress={() => onOpenProvider(p.id)}
                />
              ))}
              {(providers.length === 0 || providers.length < MAX_PROVIDERS) && (
                <View style={[s.cardPad, s.providerFoot]}>
                  {providers.length === 0 && (
                    <Text style={s.providerEmpty}>
                      ninguno todavía. cualquier API compatible con la de OpenAI:
                      openrouter, groq, gemini o un ollama propio
                    </Text>
                  )}
                  {providers.length < MAX_PROVIDERS && (
                    <Pressable
                      testID="add-provider"
                      onPress={() => onOpenProvider(null)}
                      accessibilityRole="button"
                      style={({pressed}) => [s.primary, pressed && s.primaryPressed]}>
                      <Text style={s.primaryText}>+ añadir proveedor</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          </Section>

          {providers.length > 0 && (
            <Section label="RESPALDO">
              <FallbackSection />
            </Section>
          )}

          <Section label="COMPARTIR">
            <View style={s.card}>
              <SwitchRow
                testID="share-new-chat"
                label="abrir en una conversación nueva"
                help={
                  shareToNew
                    ? 'lo que compartas desde otra app empieza una conversación nueva, escrito en el cuadro'
                    : 'lo que compartas desde otra app queda escrito en el cuadro de la conversación abierta'
                }
                on={shareToNew}
                onToggle={() => {
                  saveShareToNew(!shareToNew);
                  setShareToNew(!shareToNew);
                }}
              />
            </View>
          </Section>

          <Section label="REGISTRO">
            <View style={s.card}>
              <Pressable
                testID="open-log"
                onPress={onOpenLog}
                accessibilityRole="button"
                style={({pressed}) => [s.row, pressed && s.pressed]}>
                <View style={s.controlRow}>
                  <Text style={s.controlLabel}>lo que hizo la app</Text>
                  <Text style={s.actionText}>ver</Text>
                </View>
                <Text style={s.help}>
                  búsquedas, cargas de modelo, respuestas y avisos de esta sesión
                </Text>
              </Pressable>
            </View>
          </Section>

          <View style={s.noteRow}>
            <View style={s.noteIcon}>
              <Icon name="lock" size={icon.inline} tint={theme.text.tertiary} />
            </View>
            <Text style={s.note}>
              Un modelo local (.gguf o .litertlm) corre en el teléfono: lo que
              escribas no sale de él, salvo las búsquedas web que pida el modelo.
              Con un modelo remoto, cada mensaje viaja a su proveedor junto con
              toda la conversación. Las claves de API se guardan cifradas con el
              Keystore; las conversaciones, en disco local y sin cifrar.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Estilos ─── */

const U = layout.settingsUi;

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    fill: {flex: 1},

    header: {
      paddingHorizontal: space.screen,
      paddingTop: U.padTop,
      gap: U.headerGap,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    title: {...type.greeting, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    closeText: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      color: t.text.secondary,
    },
    headerPill: {
      alignSelf: 'flex-start',
      maxWidth: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: U.pillGap,
      paddingVertical: U.pillPadY,
      paddingHorizontal: U.pillPadX,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.pill,
    },
    dot: {
      width: layout.pill.dot,
      height: layout.pill.dot,
      borderRadius: layout.pill.dot / 2,
      backgroundColor: t.success,
    },
    dotOff: {backgroundColor: t.text.tertiary},
    headerPillText: {...type.label, color: t.text.secondary, flexShrink: 1},

    content: {
      paddingHorizontal: space.screen,
      paddingTop: U.sectionsGap,
      gap: U.sectionsGap,
    },
    section: {gap: U.labelGap},
    sectionLabel: {
      ...type.label,
      fontFamily: fontFamily.medium,
      letterSpacing: layout.sectionTracking,
      color: t.text.tertiary,
      marginHorizontal: U.labelIndent,
    },

    card: {
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.card,
      overflow: 'hidden',
    },
    cardPad: {padding: U.cardPad},
    // El selector de temas se desplaza de lado: el relleno horizontal lo pone
    // él, para que las tarjetas lleguen al borde al desplazarse.
    themeCard: {paddingVertical: U.cardPad},
    row: {padding: U.cardPad},
    rowDivider: {borderBottomWidth: hairline, borderBottomColor: t.border.divider},
    pressed: {backgroundColor: t.bg.input},

    controlRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
    },
    controlRowCenter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: U.rowGap,
    },
    controlLabel: {...type.body, color: t.text.primary},
    value: {...type.body, fontFamily: fontFamily.semibold, color: t.text.primary},
    meta: {...type.label, color: t.text.tertiary},
    help: {...type.label, lineHeight: U.helpLineHeight, color: t.text.tertiary},

    tempRow: {gap: U.rowGap},
    rangeRow: {flexDirection: 'row', justifyContent: 'space-between'},

    switchRow: {flexDirection: 'row', alignItems: 'center', gap: U.switchGap},
    switchText: {flex: 1, gap: U.helpGap},

    ctxRow: {gap: U.ctxGap},
    stepper: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: t.bg.input,
      borderRadius: t.radii.pill,
    },
    stepButton: {
      width: U.stepButtonWidth,
      height: U.stepButtonHeight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    step: {
      fontFamily: fontFamily.regular,
      fontSize: U.stepSize,
      color: t.text.primary,
    },
    stepValue: {
      fontFamily: fontFamily.semibold,
      fontSize: type.item.fontSize,
      color: t.text.primary,
      minWidth: U.stepValueMin,
      textAlign: 'center',
    },

    promptCard: {gap: U.rowGap},
    prompt: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      lineHeight: U.promptLineHeight,
      color: t.text.secondary,
    },
    promptInput: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      lineHeight: U.promptLineHeight,
      color: t.text.primary,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.chip,
      padding: U.promptInputPad,
    },
    editPill: {
      height: U.editHeight,
      paddingHorizontal: U.editPadX,
      justifyContent: 'center',
      backgroundColor: t.bg.input,
      borderRadius: t.radii.pill,
    },
    editText: {...type.secondary, color: t.text.primary},
    actionText: {...type.label, color: t.text.secondary},
    /** Un nombre largo se corta y no empuja lo que tiene al lado. */
    shrink: {flexShrink: 1, marginRight: U.rowGap},

    searchRow: {flexDirection: 'row', alignItems: 'center', gap: U.rowGap},
    searchValue: {
      fontFamily: fontFamily.regular,
      fontSize: type.button.fontSize,
      color: t.text.secondary,
      flexShrink: 0,
    },
    keyBlock: {
      gap: U.ctxGap,
      borderTopWidth: hairline,
      borderTopColor: t.border.divider,
    },
    keyState: {...type.label, color: t.text.tertiary, flexShrink: 1},
    keyActions: {flexDirection: 'row', gap: U.switchGap},
    keyInput: {
      ...type.body,
      flex: 1,
      color: t.text.primary,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.chip,
      paddingHorizontal: U.promptInputPad,
      paddingVertical: 0,
      minHeight: space.touch,
    },
    // Sin color de error en la paleta: el error se distingue por subir de tono.
    keyError: {...type.label, color: t.text.primary},

    localNote: {
      ...type.label,
      lineHeight: U.helpLineHeight,
      color: t.text.primary,
      marginHorizontal: U.labelIndent,
    },

    providerRow: {gap: U.helpGap},
    // Sin color de error en la paleta y con el acento reservado al estado vivo,
    // una clave que hay que volver a poner se distingue por subir de tono.
    providerAttention: {
      ...type.label,
      lineHeight: U.helpLineHeight,
      color: t.text.primary,
    },
    providerFoot: {gap: U.ctxGap + U.helpGap},
    providerEmpty: {
      ...type.secondary,
      lineHeight: U.emptyLineHeight,
      color: t.text.secondary,
    },
    primary: {
      alignSelf: 'flex-start',
      height: U.primaryHeight,
      paddingHorizontal: U.primaryPadX,
      justifyContent: 'center',
      // Como en la maqueta: text.primary con letra en bg.app, el par de más
      // contraste de cada tema. Los colores de enviar no llegan a 4.5:1 como
      // texto en tsubaki, sakura y matcha.
      backgroundColor: t.text.primary,
      borderRadius: t.radii.pill,
    },
    primaryPressed: {opacity: 0.8},
    primaryText: {...type.suggestion, color: t.bg.app},
    secondary: {
      height: U.primaryHeight,
      paddingHorizontal: U.primaryPadX,
      justifyContent: 'center',
      borderWidth: hairline,
      borderColor: t.border.control,
      borderRadius: t.radii.pill,
    },
    secondaryText: {...type.suggestion, color: t.text.primary},
    imageActions: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: U.pillGap},
    grow: {flex: 1},
    thumb: {
      width: layout.appearance.thumb,
      height: layout.appearance.thumb,
      borderRadius: radius.listItem,
      backgroundColor: t.bg.input,
    },

    noteRow: {
      flexDirection: 'row',
      gap: U.noteGap,
      paddingHorizontal: U.labelIndent,
    },
    noteIcon: {marginTop: U.noteIconTop},
    note: {
      ...type.label,
      lineHeight: U.noteLineHeight,
      color: t.text.tertiary,
      flex: 1,
    },
  });
