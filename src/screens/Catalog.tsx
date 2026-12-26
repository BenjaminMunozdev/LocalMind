import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {switchModel} from '../lib/modelSwitch';
import {listModels} from '../lib/openai/client';
import {ProviderError} from '../lib/openai/errors';
import {displayModelId, resolveProviderConfig} from '../lib/providers';
import {
  loadCatalog,
  loadFavorites,
  loadProvider,
  saveCatalog,
  setFavorite,
  type CatalogCache,
  type CatalogModel,
} from '../lib/storage';
import {relativeTime} from '../lib/time';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  hairline,
  metric,
  space,
  type,
  type Theme,
} from '../theme';
import {grouped, tr} from '../lib/i18n';

/* ─── Fila ─── */

function CatalogRow({
  model,
  favorite,
  active,
  onPick,
  onToggleFavorite,
}: {
  model: CatalogModel;
  favorite: boolean;
  active: boolean;
  onPick: () => void;
  onToggleFavorite: () => void;
}) {
  const s = useStyles(makeStyles);
  const meta = [
    model.name ? displayModelId(model.id) : null,
    model.contextLength
      ? `ctx ${grouped(model.contextLength)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      testID={`catalog-model-${model.id}`}
      onPress={onPick}
      style={({pressed}) => [s.row, pressed && s.pressed]}>
      <View style={s.rowText}>
        <View style={s.rowHead}>
          <Text style={s.mark}>{active ? '›' : ''}</Text>
          <Text style={s.name} numberOfLines={1}>
            {model.name ?? displayModelId(model.id)}
          </Text>
        </View>
        {meta ? (
          <Text style={s.meta} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
      </View>
      {/* Marca de favorito: no es estado vivo, así que no lleva acento. */}
      <Pressable
        testID={`star-${model.id}`}
        onPress={onToggleFavorite}
        hitSlop={space.unit * 3}
        style={s.star}>
        <Text style={favorite ? s.starOn : s.starOff}>
          {favorite ? '★' : '☆'}
        </Text>
      </Pressable>
    </Pressable>
  );
}

/* ─── Pantalla ─── */

type Fetch =
  | {kind: 'idle'}
  | {kind: 'loading'}
  | {kind: 'failed'; message: string};

/**
 * Lista completa de modelos de un proveedor, desde su `/models`.
 *
 * Con cientos de modelos (OpenRouter pasa de cuatrocientos) no se trata de
 * recorrerla cada vez: aquí se buscan y se marcan favoritos, y el selector
 * enseña solo esos. Si el proveedor no expone `/models`, el id se escribe a
 * mano en la búsqueda.
 */
export default function Catalog({
  llm,
  providerId,
  onClose,
  onPicked,
}: {
  llm: UseLlamaModel;
  providerId: string;
  /** Vuelve al selector. */
  onClose: () => void;
  /** Se eligió un modelo: vuelve a la conversación. */
  onPicked: () => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [provider] = useState(() => loadProvider(providerId));
  const [cache, setCache] = useState<CatalogCache | null>(() =>
    loadCatalog(providerId),
  );
  const [favorites, setFavorites] = useState<Set<string>>(
    () =>
      new Set(
        loadFavorites()
          .filter(f => f.providerId === providerId)
          .map(f => f.modelId),
      ),
  );
  const [query, setQuery] = useState('');
  const [fetchState, setFetchState] = useState<Fetch>({kind: 'idle'});

  const refresh = useCallback(async () => {
    setFetchState({kind: 'loading'});
    try {
      const config = await resolveProviderConfig(providerId);
      const models = await listModels(config);
      saveCatalog(providerId, models);
      setCache(loadCatalog(providerId));
      setFetchState({kind: 'idle'});
    } catch (err) {
      setFetchState({
        kind: 'failed',
        message:
          err instanceof ProviderError
            ? err.message
            : tr('catalogo.no_se_pudo_pedir_la'),
      });
    }
  }, [providerId]);

  // Sin lista guardada se pide al entrar; con ella, solo si el usuario quiere.
  useEffect(() => {
    if (!loadCatalog(providerId)) {
      refresh();
    }
  }, [providerId, refresh]);

  const toggleFavorite = useCallback(
    (modelId: string) => {
      const next = !favorites.has(modelId);
      setFavorite(providerId, modelId, next);
      setFavorites(prev => {
        const copy = new Set(prev);
        if (next) {
          copy.add(modelId);
        } else {
          copy.delete(modelId);
        }
        return copy;
      });
    },
    [favorites, providerId],
  );

  const pick = useCallback(
    (modelId: string, rememberAsFavorite = false) => {
      if (!provider) {
        return;
      }
      switchModel(llm, {kind: 'remote', provider: provider.name}, () => {
        if (rememberAsFavorite) {
          // Un id escrito a mano no está en ninguna lista: si no se guarda
          // como favorito, no habría forma de volver a él desde el selector.
          setFavorite(providerId, modelId, true);
        }
        llm.selectRemoteModel(providerId, modelId);
        onPicked();
      });
    },
    [llm, onPicked, provider, providerId],
  );

  const models = useMemo(() => cache?.models ?? [], [cache]);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      needle
        ? models.filter(
            m =>
              m.id.toLowerCase().includes(needle) ||
              (m.name ?? '').toLowerCase().includes(needle),
          )
        : models,
    [models, needle],
  );
  const typedId = query.trim();
  // Un id de modelo no lleva espacios: con ellos es una búsqueda, no un id.
  const offerTyped =
    typedId.length > 0 &&
    !/\s/.test(typedId) &&
    !models.some(m => m.id === typedId);

  const manualRow = (
    <Pressable
      testID="catalog-manual"
      onPress={() => pick(typedId, true)}
      style={({pressed}) => [s.manual, pressed && s.pressed]}>
      <Text style={[s.actionText, s.manualText]} numberOfLines={1}>
        {tr('catalogo.usar_tal_cual', {id: typedId})}
      </Text>
      <Text style={s.manualHint}>{tr('catalogo.queda_en_favoritos')}</Text>
    </Pressable>
  );

  const active = llm.activeModel;
  const isActive = (modelId: string) =>
    active?.kind === 'remote' &&
    active.providerId === providerId &&
    active.model === modelId;

  const headerMeta =
    fetchState.kind === 'loading'
      ? tr('catalogo.pidiendo_la_lista_de_modelos')
      : cache
      ? tr('catalogo.modelos_lista_pedida', {n: models.length, cuando: relativeTime(cache.fetchedAt)})
      : tr('catalogo.sin_lista_todavia');

  if (!provider) {
    return (
      <View style={[s.root, {paddingTop: insets.top}]}>
        <View style={s.header}>
          <View style={s.headerRow}>
            <Text style={s.title}>{tr('comun.modelos')}</Text>
            <Pressable onPress={onClose} hitSlop={space.unit * 3} style={s.action}>
              <Text style={s.actionText}>{tr('comun.cerrar')}</Text>
            </Pressable>
          </View>
          <Text style={s.headerMeta}>{tr('comun.ese_proveedor_ya_no_existe')}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <View style={s.header}>
          <View style={s.headerRow}>
            <Text style={s.title} numberOfLines={1}>
              {provider.name}
            </Text>
            <Pressable
              testID="catalog-close"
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

        <View style={s.searchRow}>
          <Text style={s.caretMark}>›</Text>
          <TextInput
            testID="catalog-search"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={tr('catalogo.buscar_o_escribir_un_id')}
            placeholderTextColor={theme.text.disabled}
            selectionColor={theme.text.secondary}
            style={s.search}
          />
          <Pressable
            testID="catalog-refresh"
            onPress={refresh}
            disabled={fetchState.kind === 'loading'}
            hitSlop={space.unit * 3}>
            <Text style={fetchState.kind === 'loading' ? s.live : s.actionText}>
              {fetchState.kind === 'loading' ? tr('catalogo.pidiendo') : tr('catalogo.actualizar')}
            </Text>
          </Pressable>
        </View>

        {fetchState.kind === 'failed' && (
          <Text testID="catalog-error" style={s.error}>
            {fetchState.message}
            {tr('catalogo.puedes_escribir_el_id_del')}
          </Text>
        )}

        <FlatList
          style={s.fill}
          data={visible}
          keyExtractor={m => m.id}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={20}
          renderItem={({item}) => (
            <CatalogRow
              model={item}
              favorite={favorites.has(item.id)}
              active={isActive(item.id)}
              onPick={() => pick(item.id)}
              onToggleFavorite={() => toggleFavorite(item.id)}
            />
          )}
          // Sin coincidencias, el id escrito va arriba: es lo único que hay.
          // Con ellas, al final, para no empujar la lista.
          ListHeaderComponent={
            offerTyped && visible.length === 0 ? manualRow : null
          }
          ListFooterComponent={
            offerTyped && visible.length > 0 ? manualRow : null
          }
          ListEmptyComponent={
            // Sin lista porque falló la petición, «vacía» sería mentira: el error
            // ya dice lo que pasa.
            fetchState.kind !== 'idle' || offerTyped ? null : (
              <Text style={s.emptyText}>
                {needle ? tr('comun.nada_coincide_con_la_busqueda') : tr('catalogo.la_lista_esta_vacia')}
              </Text>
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

    /* Búsqueda: la misma fila de entrada que la conversación. */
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
    search: {
      ...type.body,
      color: t.text.primary,
      flex: 1,
      padding: 0,
      margin: 0,
    },
    live: {...type.label, color: t.text.primary},
    // Sin color de error en la paleta: el error se distingue por subir de tono.
    error: {
      ...type.label,
      color: t.text.primary,
      paddingHorizontal: space.screen,
      paddingVertical: metric.models.metaTop,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },

    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: metric.models.barGap,
      paddingHorizontal: space.screen,
      paddingTop: metric.models.rowTop,
      paddingBottom: metric.models.rowBottom,
      borderBottomWidth: hairline,
      borderBottomColor: t.border.divider,
    },
    pressed: {backgroundColor: t.bg.input},
    rowText: {flex: 1},
    rowHead: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: metric.models.markGap,
    },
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
    star: {justifyContent: 'center', minHeight: space.touch},
    starOn: {...type.body, color: t.text.primary},
    starOff: {...type.body, color: t.text.disabled},

    manual: {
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
    manualText: {flexShrink: 1},
    manualHint: {...type.label, color: t.text.tertiary},
    emptyText: {
      ...type.secondary,
      color: t.text.tertiary,
      paddingHorizontal: space.screen,
      paddingTop: metric.turn.top,
    },
  });
