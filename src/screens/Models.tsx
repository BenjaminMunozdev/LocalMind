import React, {useCallback, useEffect, useState} from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {InstalledModel, UseLlamaModel} from '../hooks/useLlamaModel';
import {color, fontFamily, hairline, metric, space, type} from '../theme';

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
}: {
  model: InstalledModel;
  memory: {usedBytes: number; totalBytes: number} | null;
  onPick: () => void;
  onDelete: () => void;
}) {
  const meta = [
    gb(model.sizeBytes),
    model.contextLength ? `ctx ${model.contextLength.toLocaleString('es-ES')}` : null,
    model.quantization,
    model.isLoaded ? null : 'en disco',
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
    <Pressable
      testID={`model-${model.fileName}`}
      onPress={onPick}
      onLongPress={onDelete}
      onPressIn={() => setTouched(true)}
      onPressOut={() => setTouched(false)}
      style={[s.row, touched && s.pressed]}>
      <View style={s.rowHead}>
        <Text style={s.mark}>{model.isLoaded ? '›' : ''}</Text>
        <Text style={s.name} numberOfLines={1}>
          {model.name}
        </Text>
        {model.isLoaded && <Text style={s.resident}>EN MEMORIA</Text>}
      </View>
      <View style={s.metaRow}>
        <Text style={s.meta}>{meta}</Text>
        {touched && <Text style={s.hint}>mantener para borrar</Text>}
      </View>
      {model.isLoaded && memory && (
        <View style={s.barRow}>
          <Text style={s.barText}>
            <Text style={s.barOn}>{on}</Text>
            <Text style={s.barOff}>{off}</Text>
          </Text>
          <Text style={s.meta}>
            {gb(memory.usedBytes)} / {gb(memory.totalBytes)} del proceso
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/* ─── Pantalla ─── */

export default function Models({
  llm,
  onClose,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [models, setModels] = useState<InstalledModel[]>([]);

  const {listModels, modelsVersion, refreshProcessMemory} = llm;

  // Se vuelve a pedir la lista en cada cambio: isLoaded es estado vivo.
  useEffect(() => {
    let cancelled = false;
    listModels().then(found => {
      if (!cancelled) {
        setModels(found);
      }
    });
    refreshProcessMemory();
    return () => {
      cancelled = true;
    };
  }, [listModels, modelsVersion, refreshProcessMemory]);

  /**
   * Cambiar de modelo con la conversación puesta.
   *
   * El historial del modelo anterior se le pasa entero al siguiente, y basta
   * un modelo especializado para envenenar los turnos que vengan. Se pregunta
   * en vez de decidir por el usuario: a veces continuar es justo lo que quiere.
   *
   * Archivar no pierde nada: la conversación queda en el historial y solo
   * deja de acompañar al modelo nuevo.
   */
  const switchModel = useCallback(
    (load: () => void) => {
      if (!llm.hasConversation()) {
        load();
        return;
      }
      Alert.alert(
        'cambiar de modelo',
        'La conversación actual pasaría entera al modelo nuevo como contexto. ' +
          'Archivarla la guarda en el historial y empieza otra.',
        [
          {text: 'cancelar', style: 'cancel'},
          {
            text: 'archivar',
            onPress: () => {
              llm.newConversation();
              load();
            },
          },
          {text: 'conservar', onPress: load},
        ],
      );
    },
    [llm],
  );

  const handlePick = useCallback(
    (model: InstalledModel) => {
      if (model.isLoaded) {
        onClose();
        return;
      }
      // Importar deja al usuario en el selector; elegir uno vuelve al chat.
      switchModel(() => {
        llm.loadModelByPath(model.path, model.name);
        onClose();
      });
    },
    [llm, onClose, switchModel],
  );

  const handleDelete = useCallback(
    (model: InstalledModel) => {
      Alert.alert(
        'borrar modelo',
        `${model.name} se borrará del dispositivo. Habrá que volver a importarlo.`,
        [
          {text: 'cancelar', style: 'cancel'},
          {
            text: 'borrar',
            style: 'destructive',
            onPress: () => llm.deleteModel(model.fileName),
          },
        ],
      );
    },
    [llm],
  );

  const totalBytes = models.reduce((sum, m) => sum + m.sizeBytes, 0);
  const loaded = models.filter(m => m.isLoaded).length;
  const headerMeta = [
    `${models.length} instalados`,
    `${gb(totalBytes)} en disco`,
    loaded ? `${loaded} en memoria` : 'ninguno en memoria',
  ].join(' · ');

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <StatusBar barStyle="light-content" backgroundColor={color.bg.base} />

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>modelos</Text>
          <Pressable onPress={onClose} hitSlop={space.rhythm * 3} style={s.action}>
            <Text style={s.actionText}>cerrar</Text>
          </Pressable>
        </View>
        <Text style={s.headerMeta}>{headerMeta}</Text>
      </View>

      <ScrollView style={s.fill} showsVerticalScrollIndicator={false}>
        {models.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyText}>
              Ningún .gguf importado todavía.
            </Text>
          </View>
        ) : (
          models.map(model => (
            <ModelRow
              key={model.fileName}
              model={model}
              memory={llm.processMemory}
              onPick={() => handlePick(model)}
              onDelete={() => handleDelete(model)}
            />
          ))
        )}
      </ScrollView>

      <View style={s.footer}>
        <Pressable
          onPress={() => switchModel(() => llm.pickAndLoadModel())}
          style={({pressed}) => [s.import, pressed && s.pressed]}>
          <Text style={s.importText}>+ importar .gguf</Text>
          <Text style={s.importHint}>desde archivos</Text>
        </Pressable>
        <Text style={[s.note, {paddingBottom: insets.bottom + metric.models.noteBottom}]}>
          descargar un modelo requiere red. inferir no. mantén pulsada una fila
          para borrarla.
        </Text>
      </View>
    </View>
  );
}

/* ─── Estilos ─── */

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: color.bg.base},
  fill: {flex: 1},

  header: {
    paddingHorizontal: space.gutter,
    paddingTop: metric.header.top,
    paddingBottom: metric.header.bottomLoose,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.strong,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    minHeight: space.touch,
  },
  title: {...type.lead, color: color.fg.hi},
  action: {justifyContent: 'center', minHeight: space.touch},
  actionText: {...type.meta, color: color.fg.dim},
  headerMeta: {
    ...type.meta,
    color: color.fg.mute,
    marginTop: metric.header.metaTop,
  },

  row: {
    paddingHorizontal: space.gutter,
    paddingTop: metric.models.rowTop,
    paddingBottom: metric.models.rowBottom,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.hair,
  },
  pressed: {backgroundColor: color.bg.press},
  rowHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: metric.models.markGap,
  },
  mark: {
    ...type.body,
    color: color.accent,
    width: metric.models.markWidth,
  },
  name: {
    ...type.body,
    // El artboard pide peso 500 e interlineado 22 para el nombre del modelo,
    // que la escala de la hoja no contempla en type.body.
    fontFamily: fontFamily.medium,
    lineHeight: metric.models.nameLineHeight,
    color: color.fg.hi,
    flex: 1,
  },
  resident: {...type.nano, color: color.accent},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: metric.models.barGap,
    marginTop: metric.models.metaTop,
    paddingLeft: metric.models.metaIndent,
  },
  meta: {...type.meta, color: color.fg.mute},
  // El acento queda para el estado vivo; una acción disponible no lo es.
  hint: {...type.meta, color: color.fg.dim},
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metric.models.barGap,
    marginTop: metric.models.barTop,
    paddingLeft: metric.models.metaIndent,
  },
  barText: {...type.meta},
  barOn: {color: color.accent},
  barOff: {color: color.rule.strong},

  empty: {
    paddingHorizontal: space.gutter,
    paddingTop: metric.turn.top,
  },
  emptyText: {...type.ui, color: color.fg.mute},

  footer: {borderTopWidth: hairline, borderTopColor: color.rule.strong},
  import: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space.gutter,
    paddingVertical: metric.models.actionY,
    minHeight: space.touch,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.hair,
  },
  importText: {...type.meta, color: color.fg.dim},
  importHint: {...type.meta, color: color.fg.mute},
  note: {
    ...type.meta,
    color: color.fg.mute,
    paddingHorizontal: space.gutter,
    paddingTop: metric.models.noteTop,
  },
});
