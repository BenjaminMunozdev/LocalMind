import React, {useCallback, useEffect, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {Alert} from '../lib/dialog';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {InstalledModel, UseLlamaModel} from '../hooks/useLlamaModel';
import {checkDownloads} from '../lib/models';
import {confirmLoad} from '../lib/confirmLoad';
import {isGpuOnlyModel, isLiteRtModel} from '../lib/engines/litert';
import {switchModel} from '../lib/modelSwitch';
import {
  displayModelId,
  keyNeedsAttention,
  keyStateLabel,
  keyStateOf,
  type KeyState,
} from '../lib/providers';
import {
  loadBackendChoice,
  loadCatalog,
  loadFavorites,
  loadProviders,
  setFavorite,
  type CatalogModel,
  type StoredProvider,
} from '../lib/storage';
import Icon from '../components/Icon';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  hairline,
  icon,
  metric,
  space,
  type,
  type Theme,
} from '../theme';
import {grouped, tr} from '../lib/i18n';

const GB = 1024 ** 3;
/** Casillas de la barra de memoria del artboard. */
const BAR_CELLS = 12;

function gb(bytes: number): string {
  return `${(bytes / GB).toFixed(1)} GB`;
}

/** Barra de bloques llenos y vacíos, como en el diseño. */
function bar(fraction: number, cells: number): [string, string] {
  const filled = Math.max(0, Math.min(cells, Math.round(fraction * cells)));
  return ['█'.repeat(filled), '█'.repeat(cells - filled)];
}

/* ─── Fila ─── */

function ModelRow({
  model,
  memory,
  onPick,
  onDelete,
  onOptions,
}: {
  model: InstalledModel;
  memory: {usedBytes: number; totalBytes: number} | null;
  onPick: () => void;
  onDelete: () => void;
  /** El cuadro «+» de la derecha; solo en los .gguf. */
  onOptions?: () => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const meta = [
    gb(model.sizeBytes + (model.mmproj?.sizeBytes ?? 0)),
    model.runtime === 'litert' ? 'LiteRT' : null,
    model.mmproj ? tr('modelos.lee_imagenes') : null,
    model.contextLength ? `ctx ${grouped(model.contextLength)}` : null,
    model.quantization,
    model.isLoaded ? null : tr('modelos.en_disco'),
  ]
    .filter(Boolean)
    .join(' · ');

  const [on, off] =
    memory && memory.totalBytes > 0
      ? bar(memory.usedBytes / memory.totalBytes, BAR_CELLS)
      : ['', ''];

  // El borrado por pulsación larga no se descubre solo: al tocar la fila se
  // anuncia en la línea de metadatos, que ya existe y no desplaza nada.
  const [touched, setTouched] = useState(false);

  return (
    <View style={s.rowWrap}>
      <Pressable
        testID={`model-${model.fileName}`}
        onPress={onPick}
        onLongPress={onDelete}
        onPressIn={() => setTouched(true)}
        onPressOut={() => setTouched(false)}
        style={[s.row, s.rowMain, touched && s.pressed]}>
        <View style={s.rowHead}>
          <Text style={s.mark}>{model.isLoaded ? '›' : ''}</Text>
          <Text style={s.name} numberOfLines={1}>
            {model.name}
          </Text>
          {model.isLoaded && <Text style={s.resident}>{tr('modelos.en_memoria')}</Text>}
        </View>
        <View style={s.metaRow}>
          <Text style={s.meta}>{meta}</Text>
          {touched && <Text style={s.hint}>{tr('modelos.mantener_para_borrar')}</Text>}
        </View>
        {model.isLoaded && memory && (
          <View style={s.barRow}>
            <Text style={s.barText}>
              <Text style={s.barOn}>{on}</Text>
              <Text style={s.barOff}>{off}</Text>
            </Text>
            <Text style={s.meta}>
              {tr('modelos.del_proceso', {usados: gb(memory.usedBytes), total: gb(memory.totalBytes)})}
            </Text>
          </View>
        )}
      </Pressable>
      {onOptions && (
        <Pressable
          testID={`options-${model.fileName}`}
          onPress={onOptions}
          accessibilityRole="button"
          accessibilityLabel={
            model.mmproj ? tr('modelos.lector_de_imagenes') : tr('modelos.agregar_lector_de_imagenes')
          }
          style={({pressed}) => [s.options, pressed && s.pressed]}>
          <Icon name="plus" size={icon.header} tint={theme.text.secondary} />
        </Pressable>
      )}
    </View>
  );
}

/**
 * Un modelo remoto. No tiene tamaño, ni cuantización, ni memoria que medir:
 * lo que se dice es su ventana, si el proveedor la publica, y que lo que se
 * le mande sale del dispositivo.
 */
function RemoteRow({
  modelId,
  info,
  active,
  favorite,
  onPick,
  onUnfavorite,
}: {
  modelId: string;
  info: CatalogModel | undefined;
  active: boolean;
  favorite: boolean;
  onPick: () => void;
  onUnfavorite: () => void;
}) {
  const s = useStyles(makeStyles);
  const [touched, setTouched] = useState(false);
  const meta = [
    info?.name ? displayModelId(modelId) : null,
    info?.contextLength
      ? `ctx ${grouped(info.contextLength)}`
      : null,
    tr('modelos.sale_del_dispositivo'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      testID={`remote-${modelId}`}
      onPress={onPick}
      onLongPress={favorite ? onUnfavorite : undefined}
      onPressIn={() => setTouched(true)}
      onPressOut={() => setTouched(false)}
      style={[s.row, touched && s.pressed]}>
      <View style={s.rowHead}>
        <Text style={s.mark}>{active ? '›' : ''}</Text>
        <Text style={s.name} numberOfLines={1}>
          {info?.name ?? displayModelId(modelId)}
        </Text>
        {active && <Text style={s.resident}>{tr('modelos.activo')}</Text>}
      </View>
      <View style={s.metaRow}>
        <Text style={s.meta} numberOfLines={1}>
          {meta}
        </Text>
        {touched && favorite && (
          <Text style={s.hint}>{tr('modelos.mantener_para_quitar')}</Text>
        )}
      </View>
    </Pressable>
  );
}

/** Lo que el selector enseña de un proveedor. */
interface ProviderSection {
  provider: StoredProvider;
  /** Favoritos, y el activo aunque no lo sea: no puede desaparecer de aquí. */
  modelIds: string[];
  favorites: Set<string>;
  catalog: Map<string, CatalogModel>;
  catalogSize: number | null;
}

function sectionsFor(activeRemote: {providerId: string; model: string} | null) {
  const favorites = loadFavorites();
  return loadProviders().map((provider): ProviderSection => {
    const own = favorites
      .filter(f => f.providerId === provider.id)
      .map(f => f.modelId);
    const ids =
      activeRemote?.providerId === provider.id &&
      !own.includes(activeRemote.model)
        ? [activeRemote.model, ...own]
        : own;
    const cached = loadCatalog(provider.id);
    return {
      provider,
      modelIds: ids,
      favorites: new Set(own),
      catalog: new Map((cached?.models ?? []).map(m => [m.id, m])),
      catalogSize: cached ? cached.models.length : null,
    };
  });
}

/* ─── Pantalla ─── */

export default function Models({
  llm,
  onClose,
  onOpenCatalog,
  onOpenDownload,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
  /** Lista completa de modelos de un proveedor. */
  onOpenCatalog: (providerId: string) => void;
  /** Buscar y bajar un modelo de Hugging Face. */
  onOpenDownload: () => void;
}) {
  const s = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [models, setModels] = useState<InstalledModel[]>([]);

  const {listModels, modelsVersion, refreshProcessMemory, activeModel} = llm;
  const remoteActive = activeModel?.kind === 'remote';
  const activeRemote =
    activeModel?.kind === 'remote'
      ? {providerId: activeModel.providerId, model: activeModel.model}
      : null;

  // Se vuelve a pedir la lista en cada cambio: isLoaded es estado vivo.
  useEffect(() => {
    let cancelled = false;
    // Una descarga que terminó con la app cerrada se instala antes de listar.
    checkDownloads()
      .catch(() => [])
      .then(() => listModels())
      .then(found => {
        if (!cancelled) {
          setModels(found);
        }
      });
    // La memoria del proceso solo dice algo con un .gguf mapeado.
    if (!remoteActive) {
      refreshProcessMemory();
    }
    return () => {
      cancelled = true;
    };
  }, [listModels, modelsVersion, refreshProcessMemory, remoteActive]);

  /* ── Remotos ── */

  // Se lee del almacén al montar y tras cada cambio que lo toque.
  const [sections, setSections] = useState<ProviderSection[]>(() =>
    sectionsFor(activeRemote),
  );
  const [keyStates, setKeyStates] = useState<Record<string, KeyState>>({});
  useEffect(() => {
    let cancelled = false;
    Promise.all(
      sections.map(async sec => [sec.provider.id, await keyStateOf(sec.provider)] as const),
    ).then(entries => {
      if (!cancelled) {
        setKeyStates(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sections]);

  const pickRemote = useCallback(
    (provider: StoredProvider, modelId: string) => {
      if (
        activeModel?.kind === 'remote' &&
        activeModel.providerId === provider.id &&
        activeModel.model === modelId
      ) {
        onClose();
        return;
      }
      switchModel(llm, {kind: 'remote', provider: provider.name}, () => {
        llm.selectRemoteModel(provider.id, modelId);
        onClose();
      });
    },
    [activeModel, llm, onClose],
  );

  const unfavorite = useCallback(
    (providerId: string, modelId: string) => {
      setFavorite(providerId, modelId, false);
      setSections(sectionsFor(activeRemote));
    },
    // activeRemote se recrea en cada render; lo que importa es su contenido.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeRemote?.providerId, activeRemote?.model],
  );

  /**
   * Cambiar de modelo conserva la conversación: el cambio rápido es el caso
   * de uso. Solo se pregunta al pasar a un remoto con una conversación que
   * aún no ha salido del dispositivo (ver lib/modelSwitch).
   */
  // Importar deja al usuario en el selector; elegir uno vuelve al chat.
  const loaderFor = useCallback(
    (model: InstalledModel) => (options?: {cpu?: boolean}) =>
      switchModel(llm, {kind: 'local'}, () => {
        if (options) {
          llm.loadModelByPath(model.path, model.name, options);
        } else {
          llm.loadModelByPath(model.path, model.name);
        }
        onClose();
      }),
    [llm, onClose],
  );

  const handlePick = useCallback(
    (model: InstalledModel) => {
      if (model.isLoaded) {
        onClose();
        return;
      }
      // Si probablemente no cabe, se pregunta antes (ver lib/confirmLoad).
      // El lector de imágenes se carga con el modelo: cuenta en la memoria.
      confirmLoad(
        llm,
        {...model, sizeBytes: model.sizeBytes + (model.mmproj?.sizeBytes ?? 0)},
        loaderFor(model),
      );
    },
    [llm, onClose, loaderFor],
  );

  const confirmDelete = useCallback(
    (model: InstalledModel) => {
      Alert.alert(
        tr('modelos.borrar_modelo'),
        tr('modelos.se_borrara_del_dispositivo_habra', {nombre: model.name}),
        [
          {text: tr('comun.cancelar'), style: 'cancel'},
          {
            text: tr('comun.borrar'),
            style: 'destructive',
            onPress: () => llm.deleteModel(model.fileName),
          },
        ],
      );
    },
    [llm],
  );

  /**
   * Pulsación larga. En un .litertlm con CPU o GPU elegida, además de borrar
   * se puede cargar con la otra: elegir en la lista respeta lo elegido.
   */
  const handleLongPress = useCallback(
    (model: InstalledModel) => {
      const choice =
        isLiteRtModel(model.path) && !isGpuOnlyModel(model.path)
          ? loadBackendChoice(model.path)
          : null;
      if (!choice) {
        confirmDelete(model);
        return;
      }
      const toCpu = choice === 'gpu';
      Alert.alert(model.name, tr('modelos.elegiste_cargarlo_en', {donde: choice.toUpperCase()}), [
        {text: tr('comun.cancelar'), style: 'cancel'},
        {text: tr('comun.borrar'), style: 'destructive', onPress: () => confirmDelete(model)},
        {
          text: toCpu ? tr('comun.cargar_en_cpu') : tr('modelos.cargar_en_gpu'),
          onPress: () => loaderFor(model)({cpu: toCpu}),
        },
      ]);
    },
    [confirmDelete, loaderFor],
  );

  /** El cuadro «+» de un .gguf: agregar o quitar su lector de imágenes. */
  const handleOptions = useCallback(
    (model: InstalledModel) => {
      const attach = () =>
        llm.attachMmproj(model).catch(err =>
          Alert.alert(tr('modelos.lector_de_imagenes_2'), err?.message ?? String(err)),
        );
      if (model.mmproj) {
        Alert.alert(
          model.name,
          tr('modelos.lee_imagenes_con', {nombre: model.mmproj.name, tamano: gb(model.mmproj.sizeBytes)}),
          [
            {text: tr('comun.cancelar'), style: 'cancel'},
            {
              text: tr('modelos.quitar_lector'),
              style: 'destructive',
              onPress: () => llm.detachMmproj(model),
            },
            {text: tr('comun.cambiar'), onPress: attach},
          ],
        );
        return;
      }
      Alert.alert(
        model.name,
        tr('modelos.para_que_este_modelo_lea'),
        [
          {text: tr('comun.cancelar'), style: 'cancel'},
          {text: tr('modelos.agregar_lector'), onPress: attach},
        ],
      );
    },
    [llm],
  );

  const totalBytes = models.reduce(
    (sum, m) => sum + m.sizeBytes + (m.mmproj?.sizeBytes ?? 0),
    0,
  );
  const loaded = models.filter(m => m.isLoaded).length;
  const remoteCount = sections.reduce((n, sec) => n + sec.favorites.size, 0);
  const headerMeta = [
    tr('modelos.instalados', {n: models.length}),
    tr('modelos.en_disco_2', {total: gb(totalBytes)}),
    loaded ? tr('modelos.en_memoria_2', {n: loaded}) : tr('modelos.ninguno_en_memoria'),
    remoteCount > 0 ? tr('modelos.remotos', {n: remoteCount}) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>{tr('comun.modelos')}</Text>
          <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
            <Text style={s.actionText}>{tr('comun.cerrar')}</Text>
          </Pressable>
        </View>
        <Text style={s.headerMeta}>{headerMeta}</Text>
      </View>

      <ScrollView style={s.fill} showsVerticalScrollIndicator={false}>
        <Text style={[s.section, s.sectionFirst]}>{tr('modelos.en_este_equipo')}</Text>
        {models.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>
              {tr('modelos.todavia_no_hay_modelos_importa')}
            </Text>
          </View>
        ) : (
          models.map(model => (
            <ModelRow
              key={model.fileName}
              model={model}
              memory={llm.processMemory}
              onPick={() => handlePick(model)}
              onDelete={() => handleLongPress(model)}
              onOptions={
                model.runtime === 'llama' ? () => handleOptions(model) : undefined
              }
            />
          ))
        )}

        {/* ── Remotos, por proveedor ── */}
        {sections.length === 0 ? (
          <>
            <Text style={s.section}>{tr('modelos.remotos_2')}</Text>
            <View style={s.empty}>
              <Text style={s.emptyText}>
                {tr('modelos.ningun_proveedor_todavia_se_anaden')}
              </Text>
            </View>
          </>
        ) : (
          sections.map(sec => {
            const state = keyStates[sec.provider.id];
            return (
              <View key={sec.provider.id}>
                <Text style={s.section}>
                  {sec.provider.name.toUpperCase()}
                </Text>
                {state !== undefined && keyNeedsAttention(state) && (
                  <Text style={s.attention}>{tr('modelos.en_ajustes', {estado: keyStateLabel(state)})}</Text>
                )}
                {sec.modelIds.map(modelId => (
                  <RemoteRow
                    key={modelId}
                    modelId={modelId}
                    info={sec.catalog.get(modelId)}
                    active={
                      activeRemote?.providerId === sec.provider.id &&
                      activeRemote.model === modelId
                    }
                    favorite={sec.favorites.has(modelId)}
                    onPick={() => pickRemote(sec.provider, modelId)}
                    onUnfavorite={() => unfavorite(sec.provider.id, modelId)}
                  />
                ))}
                <Pressable
                  testID={`catalog-${sec.provider.id}`}
                  onPress={() => onOpenCatalog(sec.provider.id)}
                  style={({pressed}) => [s.import, pressed && s.pressed]}>
                  <Text style={s.importText}>
                    {sec.modelIds.length === 0
                      ? tr('modelos.elegir_un_modelo')
                      : tr('modelos.todos_los_modelos')}
                  </Text>
                  <Text style={s.importHint}>
                    {sec.catalogSize !== null
                      ? tr('modelos.en_la_lista', {n: sec.catalogSize})
                      : tr('modelos.marca_favoritos_para_tenerlos_aqui')}
                  </Text>
                </Pressable>
              </View>
            );
          })
        )}
      </ScrollView>

      <View style={s.footer}>
        <Pressable
          testID="open-download"
          onPress={onOpenDownload}
          style={({pressed}) => [s.import, pressed && s.pressed]}>
          <Text style={s.importText}>{tr('modelos.descargar_de_hugging_face')}</Text>
          <Text style={s.importHint}>{tr('modelos.buscar_modelos')}</Text>
        </Pressable>
        <Pressable
          onPress={() => llm.pickAndLoadModel()}
          style={({pressed}) => [s.import, pressed && s.pressed]}>
          <Text style={s.importText}>{tr('modelos.importar_modelo')}</Text>
          <Text style={s.importHint}>{tr('modelos.gguf_o_litertlm')}</Text>
        </Pressable>
        <Text style={[s.note, {paddingBottom: insets.bottom + metric.models.noteBottom}]}>
          {tr('modelos.los_modelos_de_este_equipo')}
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
    title: {...type.headerTitle, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {...type.label, color: t.text.secondary},
    headerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.header.metaTop,
    },

    rowWrap: {
      flexDirection: 'row',
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    // La línea de abajo la pone el envoltorio, que abarca también el «+».
    rowMain: {flex: 1, borderBottomWidth: 0},
    options: {
      width: metric.models.optionsWidth,
      alignItems: 'center',
      justifyContent: 'center',
      borderLeftWidth: hairline,
      borderLeftColor: t.border.divider,
    },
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
    name: {
      ...type.item,
      lineHeight: metric.models.nameLineHeight,
      color: t.text.primary,
      flex: 1,
    },
    resident: {...type.label, color: t.text.primary},
    metaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: metric.models.barGap,
      marginTop: metric.models.metaTop,
      paddingLeft: metric.models.metaIndent,
    },
    meta: {...type.label, color: t.text.tertiary},
    // El acento queda para el estado vivo; una acción disponible no lo es.
    hint: {...type.label, color: t.text.secondary},
    barRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: metric.models.barGap,
      marginTop: metric.models.barTop,
      paddingLeft: metric.models.metaIndent,
    },
    barText: {...type.label},
    barOn: {color: t.text.primary},
    barOff: {color: t.border.subtle},

    empty: {
      paddingHorizontal: space.screen,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },

    /* Etiqueta de sección, como en ajustes. */
    section: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.settings.sectionTopLoose,
      paddingBottom: metric.settings.sectionGap,
    },
    sectionFirst: {paddingTop: metric.settings.sectionTop},
    // Sin color de error en la paleta: lo que pide atención sube de tono.
    attention: {
      ...type.label,
      color: t.text.primary,
      paddingHorizontal: space.screen,
      paddingBottom: metric.settings.sectionGap,
    },
    emptyText: {...type.secondary, color: t.text.tertiary},

    footer: {borderTopWidth: hairline, borderTopColor: t.border.subtle},
    import: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: space.screen,
      paddingVertical: metric.models.actionY,
      minHeight: space.touch,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    importText: {...type.label, color: t.text.secondary},
    importHint: {...type.label, color: t.text.tertiary},
    note: {
      ...type.label,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.models.noteTop,
    },
  });
