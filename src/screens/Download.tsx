import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {readMemoryInfo} from '../lib/deviceMemory';
import {usableTotalBytes} from '../lib/engines/loadPlan';
import {
  baseName,
  cancelDownload,
  checkAccess,
  checkDownloads,
  fileUrl,
  freeBytes,
  fs,
  installedPath,
  listModelFiles,
  modelPage,
  modelFileName,
  onMeteredNetwork,
  recommendedFile,
  searchModels,
  startDownload,
  type DownloadState,
  type HfFile,
  type HfModel,
} from '../lib/models';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {hairline, metric, space, type, type Theme} from '../theme';

const GB = 1024 ** 3;
/** Margen libre que se deja además del doble del archivo. */
const SPACE_MARGIN = 0.5 * GB;
const POLL_MS = 1000;

function gb(bytes: number): string {
  return bytes < GB
    ? `${Math.round(bytes / 1024 ** 2)} MB`
    : `${(bytes / GB).toFixed(1).replace('.', ',')} GB`;
}

function count(n: number): string {
  return n >= 1e6
    ? `${(n / 1e6).toFixed(1).replace('.', ',')} M`
    : n >= 1e3
    ? `${Math.round(n / 1e3)} k`
    : String(n);
}

type Files =
  | {kind: 'loading'}
  | {kind: 'files'; files: HfFile[]}
  | {kind: 'failed'; message: string};

const ACTIVE = new Set(['pending', 'running', 'paused', 'installing']);

/**
 * Buscar un modelo en Hugging Face y bajarlo. Al tocar un modelo se ven sus
 * archivos, con lo que pesa cada uno, cuáles no caben en la memoria de este
 * teléfono y cuál conviene. La descarga la hace Android: sigue aunque se
 * salga de aquí, y al terminar el modelo aparece en la lista de modelos.
 */
export default function Download({onClose}: {onClose: () => void}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HfModel[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, Files>>({});
  const [usable, setUsable] = useState<number | null>(null);
  const [downloads, setDownloads] = useState<DownloadState[]>([]);
  const [finished, setFinished] = useState<DownloadState[]>([]);
  /** Sube al empezar una descarga, para reanudar el sondeo. */
  const [poll, setPoll] = useState(0);

  useEffect(() => {
    readMemoryInfo().then(info => info && setUsable(usableTotalBytes(info.totalBytes)));
  }, []);

  const search = useCallback(async (q: string) => {
    setSearching(true);
    setError(null);
    try {
      setResults(await searchModels(q));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }, []);

  // Al entrar, los más descargados.
  useEffect(() => {
    search('');
  }, [search]);

  // Cada segundo mientras haya descargas en curso; una vez al entrar.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const states = await checkDownloads();
      if (!alive) {
        return;
      }
      const active = states.filter(d => ACTIVE.has(d.status));
      const done = states.filter(d => !ACTIVE.has(d.status));
      setDownloads(active);
      if (done.length > 0) {
        setFinished(prev => [...done, ...prev]);
      }
      if (active.length > 0) {
        timer = setTimeout(run, POLL_MS);
      }
    };
    run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [poll]);

  const toggle = useCallback(
    async (repo: string) => {
      if (open[repo]) {
        setOpen(({[repo]: _closed, ...rest}) => rest);
        return;
      }
      setOpen(prev => ({...prev, [repo]: {kind: 'loading'}}));
      try {
        const files = await listModelFiles(repo);
        setOpen(prev => ({...prev, [repo]: {kind: 'files', files}}));
      } catch (err) {
        setOpen(prev => ({...prev, [repo]: {kind: 'failed', message: (err as Error).message}}));
      }
    },
    [open],
  );

  const confirm = useCallback(
    async (model: HfModel, file: HfFile) => {
      const name = baseName(file.path);
      if (model.gated) {
        const access = await checkAccess(model.id, file);
        const openPage = {text: 'abrir la página', onPress: () => Linking.openURL(modelPage(model.id))};
        if (access === 'no-token') {
          Alert.alert(
            name,
            'este modelo pide aceptar su licencia con una cuenta de hugging face. guarda un token en ajustes → hugging face y acepta la licencia en la página del modelo.',
            [{text: 'cerrar', style: 'cancel'}, openPage],
          );
          return;
        }
        if (access === 'bad-token') {
          Alert.alert(name, 'hugging face no reconoce el token guardado. revísalo en ajustes → hugging face.');
          return;
        }
        if (access === 'not-accepted') {
          Alert.alert(
            name,
            'falta aceptar la licencia de este modelo con tu cuenta (o que su autor apruebe el pedido). ábrela, acepta y vuelve a tocar el archivo.',
            [{text: 'cerrar', style: 'cancel'}, openPage],
          );
          return;
        }
      }
      const target = modelFileName(name, file.size, fileUrl(model.id, file.path));
      if (await fs.exists(installedPath(target)).catch(() => false)) {
        Alert.alert(name, 'ya está instalado: lo tienes en modelos.');
        return;
      }
      const free = await freeBytes();
      // Mientras se instala están la descarga y la copia: el doble.
      const need = file.size * 2 + SPACE_MARGIN;
      if (free !== null && free < need) {
        Alert.alert(
          name,
          `no hay espacio: hacen falta unos ${gb(need)} libres mientras se instala, y hay ${gb(free)}.`,
        );
        return;
      }
      const metered = await onMeteredNetwork();
      const lines = [
        `pesa ${gb(file.size)}.`,
        usable !== null && file.size > usable
          ? 'puede no caber en la memoria de este teléfono.'
          : null,
        metered ? `estás con datos móviles: la descarga gasta ${gb(file.size)} de tu plan.` : null,
        'sigue aunque salgas de la app; al terminar aparece en modelos.',
      ].filter(Boolean);
      Alert.alert(name, lines.join('\n\n'), [
        {text: 'cancelar', style: 'cancel'},
        {
          text: 'descargar',
          onPress: () =>
            startDownload(model.id, file, Boolean(model.gated))
              .then(() => setPoll(p => p + 1))
              .catch(err => Alert.alert(name, (err as Error).message)),
        },
      ]);
    },
    [usable],
  );

  const askCancel = useCallback((d: DownloadState) => {
    Alert.alert(baseName(d.file), '¿cancelar la descarga? se borra lo bajado.', [
      {text: 'seguir', style: 'cancel'},
      {
        text: 'cancelar descarga',
        style: 'destructive',
        onPress: () => cancelDownload(d.id).then(() => setPoll(p => p + 1)),
      },
    ]);
  }, []);

  const progress = (d: DownloadState) => {
    if (d.status === 'installing') {
      return 'instalando…';
    }
    if (d.status === 'pending') {
      return 'en cola';
    }
    const pct = d.size > 0 ? Math.floor((d.bytes / d.size) * 100) : 0;
    return [`${pct} %`, `${gb(d.bytes)} de ${gb(d.size)}`, d.note].filter(Boolean).join(' · ');
  };

  const header = (
    <>
      {downloads.map(d => (
        <Pressable
          key={d.id}
          testID={`download-${d.fileName}`}
          onPress={() => askCancel(d)}
          disabled={d.status === 'installing'}
          style={({pressed}) => [s.row, pressed && s.pressed]}>
          <View style={s.rowText}>
            <Text style={s.name} numberOfLines={1}>
              ↓ {baseName(d.file)}
            </Text>
            <Text style={s.meta}>{progress(d)}</Text>
          </View>
        </Pressable>
      ))}
      {finished.map(d => (
        <View key={`fin-${d.id}`} style={s.row}>
          <View style={s.rowText}>
            <Text style={s.name} numberOfLines={1}>
              {d.status === 'installed' ? '✓' : '×'} {baseName(d.file)}
            </Text>
            <Text style={s.meta}>
              {d.status === 'installed' ? 'instalado: está en modelos' : d.note}
            </Text>
          </View>
        </View>
      ))}
    </>
  );

  const renderFiles = (model: HfModel) => {
    const state = open[model.id];
    if (!state) {
      return null;
    }
    if (state.kind !== 'files') {
      return (
        <Text style={[s.fileNote, state.kind === 'failed' && s.error]}>
          {state.kind === 'loading' ? 'pidiendo los archivos…' : state.message}
        </Text>
      );
    }
    if (state.files.length === 0) {
      return <Text style={s.fileNote}>no trae archivos que la app pueda cargar</Text>;
    }
    const best = usable !== null ? recommendedFile(state.files, usable) : null;
    const license = model.gated ? (
      <Pressable
        key="license"
        testID={`license-${model.id}`}
        onPress={() => Linking.openURL(modelPage(model.id))}
        style={({pressed}) => [s.fileRow, pressed && s.pressed]}>
        <Text style={s.fileName}>aceptar licencia en hugging face ▸</Text>
        <Text style={s.fileMeta}>con tu cuenta</Text>
      </Pressable>
    ) : null;
    return [license, ...state.files.map(f => {
      const tag =
        f.path === best
          ? 'recomendado'
          : usable !== null && f.size > usable
          ? 'no cabe'
          : null;
      return (
        <Pressable
          key={f.path}
          testID={`file-${f.path}`}
          onPress={() => confirm(model, f)}
          style={({pressed}) => [s.fileRow, pressed && s.pressed]}>
          <Text style={[s.fileName, tag === 'no cabe' && s.dim]} numberOfLines={1}>
            {baseName(f.path)}
          </Text>
          <Text style={tag === 'recomendado' ? s.live : s.fileMeta}>
            {[gb(f.size), tag].filter(Boolean).join(' · ')}
          </Text>
        </Pressable>
      );
    })];
  };

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <View style={s.header}>
          <View style={s.headerRow}>
            <Text style={s.title}>hugging face</Text>
            <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
              <Text style={s.actionText}>cerrar</Text>
            </Pressable>
          </View>
          <Text style={s.headerMeta} numberOfLines={1}>
            {searching
              ? 'buscando'
              : usable !== null
              ? `caben archivos de hasta ${gb(usable)} en este teléfono`
              : 'modelos .gguf y .litertlm'}
          </Text>
        </View>

        <View style={s.searchRow}>
          <Text style={s.caretMark}>›</Text>
          <TextInput
            testID="hf-search"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => search(query)}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="buscar: qwen, gemma, llama…"
            placeholderTextColor={theme.text.disabled}
            selectionColor={theme.text.secondary}
            style={s.search}
          />
          <Pressable onPress={() => search(query)} disabled={searching} hitSlop={space.unit * 3}>
            <Text style={searching ? s.live : s.actionText}>buscar</Text>
          </Pressable>
        </View>

        {error && <Text style={[s.fileNote, s.error]}>{error}</Text>}

        <FlatList
          style={s.fill}
          data={results}
          keyExtractor={m => m.id}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={header}
          renderItem={({item}) => (
            <View>
              <Pressable
                testID={`hf-${item.id}`}
                onPress={() => toggle(item.id)}
                style={({pressed}) => [s.row, pressed && s.pressed]}>
                <View style={s.rowText}>
                  <View style={s.rowHead}>
                    <Text style={s.mark}>{open[item.id] ? '▾' : '▸'}</Text>
                    <Text style={s.name} numberOfLines={1}>
                      {item.id}
                    </Text>
                  </View>
                  <Text style={s.meta} numberOfLines={1}>
                    {[`${count(item.downloads)} descargas`, item.gated ? 'pide licencia' : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
              </Pressable>
              {renderFiles(item)}
            </View>
          )}
          ListEmptyComponent={
            searching || error ? null : (
              <Text style={s.fileNote}>nada coincide con la búsqueda</Text>
            )
          }
          contentContainerStyle={{paddingBottom: insets.bottom + metric.listBottom}}
        />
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
    title: {...type.headerTitle, color: t.text.primary, flexShrink: 1},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {...type.label, color: t.text.secondary},
    headerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.header.metaTop,
    },

    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: metric.footer.inputGap,
      paddingHorizontal: space.screen,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    caretMark: {...type.body, color: t.text.primary},
    search: {...type.body, color: t.text.primary, flex: 1, padding: 0, margin: 0},
    live: {...type.label, color: t.text.primary},
    // Sin color de error en la paleta: el error se distingue por subir de tono.
    error: {color: t.text.primary},

    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: space.screen,
      paddingTop: metric.models.rowTop,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    pressed: {backgroundColor: t.bg.input},
    rowText: {flex: 1},
    rowHead: {flexDirection: 'row', alignItems: 'baseline', gap: metric.models.markGap},
    mark: {...type.body, color: t.text.primary, width: metric.models.markWidth},
    name: {
      ...type.item,
      lineHeight: metric.models.nameLineHeight,
      color: t.text.primary,
      flex: 1,
    },
    meta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.models.metaTop,
      paddingLeft: metric.models.metaIndent,
    },

    fileRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: metric.models.barGap,
      paddingLeft: space.screen + metric.models.metaIndent,
      paddingRight: space.screen,
      paddingVertical: metric.models.actionY,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    fileName: {...type.label, color: t.text.secondary, flex: 1},
    fileMeta: {...type.label, color: t.text.tertiary},
    dim: {color: t.text.disabled},
    fileNote: {
      ...type.label,
      color: t.text.tertiary,
      paddingLeft: space.screen + metric.models.metaIndent,
      paddingRight: space.screen,
      paddingVertical: metric.models.actionY,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
  });
