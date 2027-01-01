import React, {
  createContext,
  memo,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import {printAnswer} from '../lib/export/html';
import {fileRequest, type AnswerFormat} from '../lib/export/request';
import {
  AppState,
  View,
  Text,
  ScrollView,
  StyleSheet,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Image,
  Pressable,
} from 'react-native';
import {Alert} from '../lib/dialog';
import type {NativeScrollEvent, NativeSyntheticEvent} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  type GenerationStats,
  type ModelStatus,
  type UseLlamaModel,
} from '../hooks/useLlamaModel';
import {gpuStrainText, memoryWarningText} from '../lib/memoryWarning';
import {isSearchNotice} from '../lib/search';
import {memoryDeathText} from '../lib/lifecycle';
import {confirmLoad} from '../lib/confirmLoad';
import {useHeat} from '../hooks/useHeat';
import {isLiteRtModel} from '../lib/engines/litert';
import {
  isLoadedModel,
  loadedModel,
  loadedPillText,
  loadedText,
  loadNotes,
  parseLoadedText,
  reducedLoadText,
  type LoadedModel,
} from '../lib/loadNotice';
import type {StoredBlock} from '../lib/chats';
import {displayModelId} from '../lib/providers';
import {splitSegments} from '../lib/segments';
import {splitBlocks} from '../lib/markdown/blocks';
import Markdown from '../components/Markdown';
import {imageUri, pickImage} from '../lib/images';
import {
  headOnly,
  misfit,
  pickDocument,
  sizeLabel,
  summarizeInParts,
  SummaryCancelled,
} from '../lib/attachments';
import {loadDocsRemote, loadProviders, saveDocsRemote} from '../lib/storage';
import type {FileRef} from '../lib/chat/types';
import CodeBlock from '../components/CodeBlock';
import Composer, {type ComposerHandle} from '../components/Composer';
import CopyAction from '../components/CopyAction';
import {answerName, saveAnswer, type SaveResult} from '../lib/export/save';
import {tablesIn} from '../lib/export/docx';
import {copyText} from '../lib/clipboard';
import Icon from '../components/Icon';
import Robot from '../components/Robot';
import ThemeBand from '../components/ThemeBand';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {useAppearance} from '../hooks/useAppearance';
import DecorLayer from '../components/DecorLayer';
import {
  hairline,
  icon,
  layout,
  radius,
  space,
  type,
  type Theme,
} from '../theme';
import {tr, useLanguage} from '../lib/i18n';

/** Margen para que el desplazamiento cierre antes de medir el fondo. */
const SETTLE_MS = 60;
/**
 * La inercia es del usuario si empieza justo al soltar el dedo. En Android el
 * scrollToEnd animado también trae su inercia, y esa no es de nadie.
 */
const FLING_AFTER_DRAG_MS = 100;

/** El contador de contexto solo aparece a partir de esta ocupación. */
const CONTEXT_WARN = 0.7;

/** De un botón redondo de 36 a los 44 de zona táctil mínima. */
const BUTTON_SLOP = (space.touch - layout.composer.button) / 2;

/**
 * Lo que sobra de la zona de copiar alrededor del icono: se descuenta de la
 * sangría para que el icono, y no su zona, quede alineado con el texto.
 */
const COPY_INSET = (layout.action.hit - icon.action) / 2;

/** De la píldora de velocidad, de 28, a los 44 de zona táctil. */
const PILL_SLOP = (space.touch - layout.pill.height) / 2;

/* ─── Block types ─── */

type Block =
  | {id: string; kind: 'user'; text: string; images?: string[]; files?: FileRef[]}
  // `partial`: el proceso murió mientras el modelo escribía esto.
  // `stats`: lectura y escritura del turno que la produjo.
  // `sources`: resultados de búsqueda que el modelo tuvo delante.
  | {
      id: string;
      kind: 'text';
      text: string;
      partial?: boolean;
      stats?: GenerationStats;
      sources?: {title: string; url: string}[];
      // `imagesModel`: el modelo que respondió leía imágenes; su archivo.
      imagesModel?: string;
    }
  | {id: string; kind: 'reasoning'; text: string; partial?: boolean}
  // `loaded` y `notes`: el aviso de carga, como píldora y lo que falló.
  | {
      id: string;
      kind: 'system';
      text: string;
      level: 'info' | 'error' | 'success';
      loaded?: LoadedModel;
      notes?: string[];
      // `model`: aviso de un cambio de modelo; sobrevive a editar y regenerar.
      model?: boolean;
    };

/** Lo que sobrevive, de lo que viene detrás, al editar o regenerar. */
function isModelNotice(b: Block): boolean {
  return b.kind === 'system' && (b.level === 'success' || b.model === true);
}

/** El número más alto entre los ids («u-12» → 12), para no repetirlos. */
function highestId(blocks: Block[]): number {
  return blocks.reduce((max, b) => {
    const n = Number(b.id.slice(b.id.lastIndexOf('-') + 1));
    return Number.isFinite(n) ? Math.max(max, n) : max;
  }, blocks.length);
}

/**
 * Lo que se puede hacer con un mensaje ya cerrado. Los bloques van
 * memoizados y solo reciben el bloque: las acciones les llegan por contexto,
 * con funciones estables, y `canAct` cambia solo al empezar y terminar un
 * turno.
 */
interface TurnActions {
  /** Hay modelo listo y nada generándose: se puede editar o regenerar. */
  canAct: boolean;
  onUserOptions: (id: string) => void;
  onRegenerate: () => void;
}

const TurnActionsContext = createContext<TurnActions>({
  canAct: false,
  onUserOptions: () => {},
  onRegenerate: () => {},
});

/** Arranques sugeridos del estado vacío. */
const starters = () => [
  tr('chat.explicame_este_trozo_de_codigo'),
  tr('chat.resume_un_archivo_del_dispositivo'),
  tr('chat.reescribe_esto_en_un_tono'),
];

/* ─── Piezas ─── */

/** Nombre del modelo para el selector: sin la extensión del archivo. */
function modelLabel(name: string | null): string {
  return name ? name.replace(/\.(gguf|litertlm)$/i, '') : tr('chat.elegir_modelo');
}

/** Pregunta que va con una imagen enviada sin texto. */
const imageOnlyPrompt = () => tr('chat.describe_esta_imagen');
/** Pregunta que va con un documento enviado sin texto. */
const fileOnlyPrompt = () => tr('chat.resume_este_documento');

/** «informe.docx · 84 KB»: la tarjeta de un documento. */
export function fileLabel(file: Pick<FileRef, 'name' | 'size' | 'truncated' | 'summary'>): string {
  const note = file.summary ? tr('chat.resumido') : file.truncated ? tr('chat.solo_el_comienzo') : '';
  return `▤ ${file.name} · ${sizeLabel(file.size)}${note}`;
}

/** El mismo aviso que la memoria: lo que va a un proveedor sale del teléfono. */
export const remoteDocsWarning = () =>
  tr('chat.con_un_modelo_remoto_el');

/** Mensaje del usuario: burbuja a la derecha, con sus imágenes encima. */
function UserBlock({
  id,
  text,
  images,
  files,
}: {
  id: string;
  text: string;
  images?: string[];
  files?: FileRef[];
}) {
  const s = useStyles(makeStyles);
  const {onUserOptions} = useContext(TurnActionsContext);
  return (
    <View style={[s.turn, s.userRow]}>
      {files?.map(file => (
        <View key={file.path} style={s.fileCard} testID="user-file">
          <Text style={s.fileCardText} numberOfLines={1} ellipsizeMode="middle">
            {fileLabel(file)}
          </Text>
        </View>
      ))}
      {images?.map(path => (
        <Image
          key={path}
          source={{uri: imageUri(path)}}
          style={s.userImage}
          resizeMode="cover"
          accessibilityLabel={tr('chat.imagen_adjunta')}
        />
      ))}
      {/* Mantener pulsado: editar o copiar, como en las apps de chat. */}
      <Pressable
        testID={`user-${id}`}
        onLongPress={() => onUserOptions(id)}
        accessibilityHint={tr('chat.manten_pulsado_para_editar_o')}
        style={s.bubble}>
        <Text style={s.bubbleText}>{text}</Text>
      </Pressable>
    </View>
  );
}

/** Regenerar la última respuesta: mismo dibujo y zona que copiar. */
function RegenerateAction() {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const {onRegenerate} = useContext(TurnActionsContext);
  return (
    <Pressable
      testID="regenerate"
      onPress={onRegenerate}
      hitSlop={(space.touch - layout.action.hit) / 2}
      accessibilityRole="button"
      accessibilityLabel={tr('chat.regenerar')}
      style={s.actionHit}>
      <Icon name="regenerate" size={icon.action} tint={theme.text.tertiary} />
    </Pressable>
  );
}

const SAVE_STATUS_MS = 2500;

/**
 * Guardar la respuesta como documento (.docx) o, si trae tablas, como
 * planilla (.xlsx) con una hoja por tabla. La app arma el archivo desde el
 * markdown: el modelo nunca lo escribe.
 */
/** Guarda la respuesta y deja un rato el resultado a la vista. */
function useSaveAnswer(text: string) {
  const [status, setStatus] = useState<Exclude<SaveResult, 'cancelled'> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) {
      clearTimeout(timer.current);
    }
  }, []);

  const save = async (format: AnswerFormat) => {
    // El PDF lo guarda el diálogo de impresión de Android: aquí solo se sabe si abrió.
    const result =
      format === 'pdf'
        ? (await printAnswer(text, answerName(text))) ? 'cancelled' : 'failed'
        : await saveAnswer(text, format);
    if (result === 'cancelled') {
      return;
    }
    setStatus(result);
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setStatus(null), SAVE_STATUS_MS);
  };
  return {status, save};
}

/**
 * El usuario pidió un Word o un Excel: la respuesta es el contenido y esta
 * tarjeta lo guarda. Un Excel sin tablas no tiene qué guardar: queda ⤓.
 */
function ExportCard({text, format}: {text: string; format: AnswerFormat}) {
  const s = useStyles(makeStyles);
  const {status, save} = useSaveAnswer(text);
  const hasTables = useMemo(() => format !== 'xlsx' || tablesIn(text).length > 0, [text, format]);
  if (!text.trim() || !hasTables) {
    return null;
  }
  const label = {
    docx: tr('chat.guardar_como_documento_word'),
    pdf: tr('chat.guardar_como_pdf'),
    xlsx: tr('chat.guardar_como_planilla_excel'),
  }[format];
  return (
    <View style={s.gutter}>
      <Pressable
        testID="export-card"
        onPress={() => save(format)}
        accessibilityRole="button"
        accessibilityLabel={label.slice(2)}
        style={s.exportCard}>
        <Text style={s.fileCardText}>{label}</Text>
      </Pressable>
      {status ? (
        <Text style={s.note} testID="export-status">
          {status === 'saved' ? tr('chat.guardado') : tr('comun.no_se_pudo_guardar')}
        </Text>
      ) : null}
    </View>
  );
}

function SaveAnswerAction({text}: {text: string}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const {status, save} = useSaveAnswer(text);

  const ask = () => {
    const tables = tablesIn(text).length;
    Alert.alert(
      tr('chat.guardar_respuesta'),
      tables === 1
        ? tr('chat.documento_o_pdf_el_texto')
        : tables > 1
        ? tr('chat.documento_o_pdf_el_texto_con', {n: tables})
        : tr('chat.como_documento_de_word_o'),
      [
        ...(tables > 0 ? [{text: tr('chat.planilla_xlsx'), onPress: () => save('xlsx')}] : []),
        {text: 'pdf', onPress: () => save('pdf')},
        {text: tr('chat.documento_docx'), onPress: () => save('docx')},
      ],
      {cancelable: true},
    );
  };

  return (
    <>
      <Pressable
        testID="save-answer"
        onPress={ask}
        hitSlop={(space.touch - layout.action.hit) / 2}
        accessibilityRole="button"
        accessibilityLabel={tr('chat.guardar_respuesta_como_archivo')}
        style={s.actionHit}>
        <Icon name="download" size={icon.action} tint={theme.text.tertiary} />
      </Pressable>
      {status ? (
        <Text style={s.note} testID="save-answer-status">
          {status === 'saved' ? tr('comun.guardada') : tr('comun.no_se_pudo_guardar')}
        </Text>
      ) : null}
    </>
  );
}

/**
 * Respuesta del modelo: prosa a todo el ancho, sin burbuja, y debajo la fila
 * de acciones con copiar a la izquierda y las métricas a la derecha.
 */
function ModelBlock({
  text,
  cursor,
  partial,
  metrics,
  stats,
  imagesModel,
  sources,
  last,
  asked,
}: {
  text: string;
  /** El usuario pidió esta respuesta como archivo. */
  asked?: AnswerFormat | null;
  cursor?: boolean;
  partial?: boolean;
  /** Mientras escribe: la velocidad en vivo, como texto. */
  metrics?: string | null;
  /** Ya cerrada: las métricas del turno, solo si hay datos reales. */
  stats?: GenerationStats | null;
  /** El modelo leía imágenes: su archivo, para la tarjeta de métricas. */
  imagesModel?: string;
  /** Resultados de búsqueda que el modelo tuvo delante. */
  sources?: {title: string; url: string}[];
  /** La última respuesta de la conversación: se puede regenerar. */
  last?: boolean;
}) {
  const s = useStyles(makeStyles);
  const {canAct} = useContext(TurnActionsContext);
  const [statsOpen, setStatsOpen] = useState(false);
  // Partir el markdown es lo caro del mensaje: solo cuando cambia el texto.
  const segments = useMemo(
    () =>
      splitSegments(text).map(segment =>
        segment.kind === 'text'
          ? {...segment, blocks: splitBlocks(segment.text)}
          : segment,
      ),
    [text],
  );

  return (
    <View style={s.turn}>
      {segments.map((segment, i) =>
        segment.kind === 'code' ? (
          <CodeBlock key={i} lang={segment.lang} code={segment.code} />
        ) : segment.kind === 'notice' ? (
          <Text key={i} style={[s.note, s.gutter]} testID="answer-notice">
            {segment.text}
          </Text>
        ) : (
          <Markdown
            key={i}
            blocks={segment.blocks}
            tail={cursor && i === segments.length - 1 ? <Caret /> : null}
          />
        ),
      )}
      {cursor && segments.length === 0 ? (
        <Text style={[s.body, s.gutter]}>
          <Caret />
        </Text>
      ) : null}
      {/*
        Un turno a medias no es una respuesta y tampoco vuelve al contexto:
        el modelo no recuerda haberlo escrito. Queda dicho aquí en vez de
        dejar que el usuario lo suponga.
      */}
      {partial ? (
        <Text style={[s.note, s.gutter]} testID="partial-note">
          {tr('chat.incompleto_la_app_se_cerro')}
        </Text>
      ) : null}
      {/* Mientras genera no hay nada cerrado que copiar. */}
      {!cursor || metrics ? (
        <View style={s.actions}>
          {!cursor ? (
            <View style={s.actionGroup}>
              <CopyAction text={text} testID="copy-answer" />
              {last && canAct ? <RegenerateAction /> : null}
              {text.trim() ? <SaveAnswerAction text={text} /> : null}
            </View>
          ) : null}
          {cursor && metrics ? <Text style={s.metrics}>{metrics}</Text> : null}
          {/*
            La velocidad de escritura en una píldora; al tocarla se despliega
            todo lo medido (lectura, escritura, si leía imágenes).
          */}
          {!cursor && stats ? (
            <Pressable
              testID="speed-pill"
              onPress={() => setStatsOpen(v => !v)}
              hitSlop={PILL_SLOP}
              accessibilityRole="button"
              accessibilityState={{expanded: statsOpen}}
              accessibilityLabel={tr('chat.metricas', {velocidad: speedLabel(stats)})}
              style={s.speedPill}>
              <Text style={s.speedText}>{speedLabel(stats)}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {!cursor && asked ? <ExportCard text={text} format={asked} /> : null}
      {!cursor && stats && statsOpen ? (
        <View style={s.statsCard} testID="stats-card">
          <Text style={s.statsText}>
            {statsLine(stats)}
            {imagesModel ? tr('chat.lee_imagenes', {modelo: imagesModel}) : ''}
          </Text>
        </View>
      ) : null}
      {/*
        De dónde sacó los datos: un modelo chico puede inventar aunque tenga
        los resultados delante, y así se comprueba.
      */}
      {!cursor && sources && sources.length > 0 ? (
        <View style={s.gutter} testID="answer-sources">
          <Text style={s.note}>{tr('chat.fuentes')}</Text>
          {sources.map((source, i) => (
            <Pressable
              key={source.url}
              onPress={() => Linking.openURL(source.url).catch(() => {})}
              accessibilityRole="link"
              testID={`answer-source-${i}`}>
              {({pressed}) => (
                <Text
                  style={[s.source, pressed && s.sourcePressed]}
                  numberOfLines={1}>
                  {`${i + 1}. ${source.title} · ${hostOf(source.url)}`}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Una línea por turno para el registro (ver lib/logFile). */
function turnLogLine(
  model: string | null,
  stats: GenerationStats | null,
  sources: {url: string}[] | null,
  text: string,
): string {
  const parts = [`[turno] ${model ?? 'sin modelo'}`];
  if (stats) {
    if (stats.promptPerSecond) {
      parts.push(
        `lectura ${stats.promptTokens ?? '?'} tok a ${formatRate(stats.promptPerSecond)} tok/s`,
      );
    }
    parts.push(
      `escritura ${stats.tokensPredicted} tok a ${formatRate(stats.tokensPerSecond)} tok/s`,
      `primer token ${formatSeconds(stats.promptMs)}`,
      `paró: ${stats.stopReason}`,
    );
  }
  if (sources?.length) {
    parts.push(`fuentes: ${sources.map(src => hostOf(src.url)).join(', ')}`);
  }
  parts.push(`${text.length} caracteres`);
  return parts.join(' · ');
}

/** "es.wikipedia.org" de una dirección, para la lista de fuentes. */
function hostOf(url: string): string {
  const m = url.match(/^https?:\/\/(?:www\.)?([^/?#]+)/i);
  return m ? m[1] : url;
}

/** Cursor de generación. */
function Caret() {
  const s = useStyles(makeStyles);
  const [on, setOn] = useState(true);
  useEffect(() => {
    const iv = setInterval(() => setOn(v => !v), 525);
    return () => clearInterval(iv);
  }, []);
  return <Text style={s.caret}>{on ? '▊' : ' '}</Text>;
}

/**
 * Razonamiento del modelo, plegado.
 *
 * Va aparte de la respuesta porque no es la respuesta: es borrador. Se pliega
 * por defecto.
 */
function ReasoningBlock({
  text,
  live,
  partial,
}: {
  text: string;
  live?: boolean;
  partial?: boolean;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const label = live
    ? tr('chat.razonando')
    : partial
    ? tr('chat.razonamiento_incompleto')
    : tr('chat.razonamiento');

  return (
    <View style={s.turn}>
      <Pressable
        testID="reasoning-toggle"
        onPress={() => setOpen(v => !v)}
        accessibilityRole="button"
        accessibilityState={{expanded: open}}
        style={s.reasoningHead}>
        <Icon
          name={open ? 'chevronDown' : 'chevronRight'}
          size={icon.chevron}
          tint={theme.text.secondary}
        />
        <Text style={s.reasoningLabel}>{label}</Text>
      </Pressable>
      {open ? <Text style={[s.reasoningText, s.gutter]}>{text}</Text> : null}
    </View>
  );
}

/**
 * Aviso del sistema: modelo cargado, error de carga o de generación. Centrado
 * y sin etiqueta; los errores, un tono más claro.
 */
function SystemBlock({
  text,
  level,
  loaded,
  notes,
}: {
  text: string;
  level: string;
  loaded?: unknown;
  notes?: unknown;
}) {
  const s = useStyles(makeStyles);
  const pill = level === 'success' ? loadedPill(text, loaded, notes) : null;
  if (pill) {
    return (
      <View style={[s.turn, s.gutter, s.loadedWrap]}>
        <View style={s.loadedPill} testID="loaded-pill">
          <View style={s.loadedDot} />
          <Text style={s.loadedText} numberOfLines={1}>
            {loadedPillText(pill.loaded)}
          </Text>
        </View>
        {pill.notes.map((note, i) => (
          <Text key={i} style={s.system}>
            {note}
          </Text>
        ))}
      </View>
    );
  }
  return (
    <View style={[s.turn, s.gutter]}>
      <Text style={level === 'error' ? s.systemError : s.system}>{text}</Text>
    </View>
  );
}

/**
 * La píldora de un aviso de carga: de sus campos, o leída del texto si es de
 * antes de la píldora. Lo guardado se valida: puede venir de otra versión.
 */
function loadedPill(
  text: string,
  loaded: unknown,
  notes: unknown,
): {loaded: LoadedModel; notes: string[]} | null {
  if (isLoadedModel(loaded)) {
    return {
      loaded,
      notes: Array.isArray(notes)
        ? notes.filter((n): n is string => typeof n === 'string')
        : [],
    };
  }
  return parseLoadedText(text);
}

/**
 * Memoizado: un bloque cerrado no cambia, así que ni los tokens del turno en
 * curso ni nada de la pantalla tienen por qué volver a dibujarlo.
 */
const RenderBlock = memo(function RenderBlockInner({
  block,
  last,
  asked,
}: {
  block: Block;
  /** El mensaje anterior del usuario pedía un archivo. */
  asked?: AnswerFormat | null;
  /** La última respuesta: lleva «regenerar». */
  last?: boolean;
}) {
  useLanguage();
  switch (block.kind) {
    case 'user':
      return <UserBlock id={block.id} text={block.text} images={block.images} files={block.files} />;
    case 'text':
      return (
        <ModelBlock
          last={last}
          asked={asked}
          text={block.text}
          partial={block.partial}
          stats={hasStats(block.stats) ? block.stats : null}
          imagesModel={
            typeof block.imagesModel === 'string' ? block.imagesModel : undefined
          }
          sources={block.sources}
        />
      );
    case 'reasoning':
      return <ReasoningBlock text={block.text} partial={block.partial} />;
    case 'system':
      return (
        <SystemBlock
          text={block.text}
          level={block.level}
          loaded={block.loaded}
          notes={block.notes}
        />
      );
    default:
      return null;
  }
});

/** "3.2k / 8.0k" — miles con una decimal. */
function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Por debajo de 10 tok/s el entero miente: 2,4 no es 2. */
function formatRate(perSecond: number): string {
  return perSecond >= 10 ? String(Math.round(perSecond)) : perSecond.toFixed(1);
}

/**
 * La píldora bajo una respuesta: la velocidad de escritura. Un proveedor que
 * no cuenta tokens no la tiene: ahí va la espera, que sí se mide.
 */
function speedLabel(stats: GenerationStats): string {
  return stats.tokensKnown
    ? `${formatRate(stats.tokensPerSecond)} tok/s`
    : tr('chat.espera', {tiempo: formatSeconds(stats.promptMs)});
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Las métricas se guardan con la conversación: una guardada a medias o por
 * otra versión no debe tumbar el render.
 */
function hasStats(stats: GenerationStats | undefined): stats is GenerationStats {
  return (
    stats != null &&
    typeof stats.promptMs === 'number' &&
    typeof stats.tokensPerSecond === 'number' &&
    typeof stats.tokensPredicted === 'number'
  );
}

/**
 * Métricas de una respuesta, solo con lo que el motor sabe de verdad: una
 * línea para la lectura del mensaje y otra para la escritura.
 */
function statsLine(stats: GenerationStats): string {
  // En remoto la espera incluye la red: no es una lectura.
  let reading = tr('chat.espera', {tiempo: formatSeconds(stats.promptMs)});
  if (stats.origin === 'local') {
    const read = stats.promptTokens ?? 0;
    const perSecond = stats.promptPerSecond ?? 0;
    reading =
      read > 0
        ? [
            tr('chat.lectura_tok', {n: read}),
            ...(perSecond > 0 ? [`${formatRate(perSecond)} tok/s`] : []),
            formatSeconds(stats.promptMs),
          ].join(' · ')
        : tr('chat.lectura', {tiempo: formatSeconds(stats.promptMs)});
  }
  const parts: string[] = [];
  // Sin cuenta de tokens del proveedor, se calla en vez de inventar.
  if (stats.tokensKnown) {
    parts.push(tr('chat.escritura_tok', {n: stats.tokensPredicted}));
    parts.push(`${formatRate(stats.tokensPerSecond)} tok/s`);
    if (stats.msPerToken > 0 && stats.tokensPredicted > 0) {
      parts.push(formatSeconds(stats.tokensPredicted * stats.msPerToken));
    }
  }
  if (stats.partial) {
    parts.push(tr('chat.parcial'));
  }
  // Sin tope de tokens, agotar la ventana es el límite real.
  if (stats.stopReason === 'contextFull') {
    parts.push(tr('chat.ventana_agotada'));
  }
  // En remoto es el max_tokens que se manda en cada petición.
  if (stats.stopReason === 'limit') {
    parts.push(
      stats.origin === 'remote' ? tr('chat.limite_del_proveedor') : tr('chat.tope_de_salida'),
    );
  }
  if (stats.stopReason === 'filtered') {
    parts.push(tr('chat.cortada_por_el_proveedor'));
  }
  return parts.length > 0 ? `${reading}\n${parts.join(' · ')}` : reading;
}

function getPlaceholder(status: ModelStatus): string {
  switch (status) {
    case 'idle':
    case 'error':
      return tr('chat.carga_un_modelo_para_empezar');
    case 'picking':
      return tr('chat.seleccionando_modelo');
    case 'loading':
      return tr('chat.cargando_modelo_en_memoria');
    case 'generating':
      return tr('chat.generando_respuesta');
    case 'ready':
      return tr('chat.pregunta_o_pide_una_tarea');
  }
}

/* ─── Pantalla ─── */

/** Abren el ajedrez escondido, en castellano o en inglés. */
const CHESS_COMMANDS = ['/ajedrez', '/chess'];

export default function Conversation({
  llm,
  onOpenModels,
  onOpenHistory,
  onOpenSettings,
  onOpenChess,
  arranging = false,
  onArrangeClose,
  shared = null,
}: {
  llm: UseLlamaModel;
  onOpenModels: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  /** /ajedrez o /chess: el juego escondido. Sin él, va al modelo. */
  onOpenChess?: () => void;
  /** Acomodando las decoraciones (desde Ajustes): van encima y se arrastran. */
  arranging?: boolean;
  onArrangeClose?: () => void;
  /** Texto compartido desde otra app: se suma a lo escrito, sin enviarse. */
  shared?: {text: string; n: number} | null;
}) {
  const s = useStyles(makeStyles);
  const {decor, wallpaper} = useAppearance().appearance;
  const closeArrange = useCallback(() => onArrangeClose?.(), [onArrangeClose]);
  // Al acomodar, el teclado se va: si no, el área de mensajes es otra.
  useEffect(() => {
    if (arranging) {
      Keyboard.dismiss();
    }
  }, [arranging]);
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  // El transcript de la conversación abierta AHORA, no el del arranque. La
  // pantalla se desmonta al ir a otra, y al volver puede haber otra abierta:
  // la del historial, o una nueva que pidió el selector. Partir de la foto
  // del arranque la enseñaba y, peor, la guardaba dentro de la abierta.
  const [blocks, setBlocks] = useState<Block[]>(
    () => llm.currentBlocks() as Block[],
  );
  // Los bloques tal como vinieron del almacén: volver a guardarlos solo
  // cambiaría su hora y su modelo, como si se hubiera usado al abrirla.
  const loadedRef = useRef<Block[]>(blocks);

  // Streaming state (kept separate for performance — only StreamBlock re-renders per token)
  const [streamText, setStreamText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  /** Imagen elegida para el próximo mensaje (ruta de la copia). */
  const [attachment, setAttachment] = useState<string | null>(null);
  const [doc, setDoc] = useState<FileRef | null>(null);
  const [tokenCount, setTokenCount] = useState(0);
  // Cronómetro del turno: el diseño muestra tok/s y segundos mientras genera,
  // y esos datos solo llegan del hook cuando la completion ya terminó.
  const [elapsed, setElapsed] = useState(0);
  // El cronómetro arranca en el PRIMER TOKEN, no al pulsar enviar: el prefill
  // del prompt son varios segundos sin generar nada, y meterlos en la división
  // daba 0 tok/s durante toda la respuesta.
  const startedAtRef = useRef(0);
  // Mientras lee el mensaje no hay tok/s que dar: se cuenta la espera aparte.
  const sentAtRef = useRef(0);
  const [waiting, setWaiting] = useState(0);
  const [streamReasoning, setStreamReasoning] = useState('');

  // Con el teclado fuera, la barra de gestos queda debajo de él: reservarle
  // sitio otra vez dejaba un hueco muerto entre la entrada y las teclas.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () =>
      setKeyboardUp(true),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboardUp(false),
    );
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const scrollRef = useRef<ScrollView | null>(null);
  const idRef = useRef(highestId(blocks));
  // Espejos para los guardados: ocurren fuera del render (en el callback de
  // token y al pasar a segundo plano), donde el estado sería el de la
  // clausura vieja.
  const blocksRef = useRef<Block[]>(blocks);
  blocksRef.current = blocks;
  const liveRef = useRef({text: '', reasoning: ''});
  const streamingRef = useRef(false);
  streamingRef.current = isStreaming;
  const prevStatusRef = useRef<ModelStatus>('idle');

  /* ─── Helpers ─── */

  function nextId(prefix: string) {
    idRef.current += 1;
    return `${prefix}-${idRef.current}`;
  }

  /* ─── Desplazamiento ─── */

  // El seguimiento se suelta al subir y no vuelve hasta que el usuario baja.
  // Pegarse al fondo en cada token hacía imposible releer lo anterior sin
  // esperar a que la respuesta terminara.
  //
  // Solo lo suelta el dedo. Un evento de scroll también llega a mitad de la
  // animación hacia el fondo, y si el texto crece más rápido que ella (a 33
  // tok/s con LiteRT, sí) ese evento ve contenido de sobra por debajo y
  // parecía que el usuario había subido: el aviso salía y la vista se quedaba
  // quieta con la respuesta corriendo.
  const atBottomRef = useRef(true);
  const draggingRef = useRef(false);
  const [pinned, setPinned] = useState(true);
  const [pending, setPending] = useState(false);

  const scrollToEnd = useCallback(() => {
    setTimeout(() => {
      // Se vuelve a mirar aquí: el usuario puede haber subido en estos 60 ms.
      if (!atBottomRef.current) {
        return;
      }
      scrollRef.current?.scrollToEnd({animated: true});
    }, SETTLE_MS);
  }, []);

  const jumpToEnd = useCallback(() => {
    atBottomRef.current = true;
    setPinned(true);
    setPending(false);
    scrollRef.current?.scrollToEnd({animated: true});
  }, []);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
      const slack =
        contentSize.height - layoutMeasurement.height - contentOffset.y;
      const bottom = slack <= layout.stream.bottomSlack;
      if (bottom) {
        atBottomRef.current = true;
        setPinned(true);
        setPending(false);
      } else if (draggingRef.current) {
        atBottomRef.current = false;
        setPinned(false);
      }
    },
    [],
  );

  // El arrastre y la inercia que deja son del usuario; lo demás, no.
  const dragEndedAtRef = useRef(0);
  const onUserScrollStart = useCallback(() => {
    draggingRef.current = true;
  }, []);
  const onUserDragEnd = useCallback(() => {
    draggingRef.current = false;
    dragEndedAtRef.current = Date.now();
  }, []);
  const onMomentumStart = useCallback(() => {
    draggingRef.current = Date.now() - dragEndedAtRef.current < FLING_AFTER_DRAG_MS;
  }, []);
  const onUserScrollEnd = useCallback(() => {
    draggingRef.current = false;
  }, []);

  useEffect(() => {
    if (atBottomRef.current) {
      scrollToEnd();
    } else {
      setPending(true);
    }
  }, [blocks, streamText, llm.status, scrollToEnd]);

  /* ─── Persistencia ─── */

  // Turno cerrado: se escribe entero. El hook combina estos bloques con
  // messagesRef en una sola clave para que no se desincronicen.
  const persistChat = llm.persistChat;
  useEffect(() => {
    if (isStreaming || blocks === loadedRef.current) {
      return;
    }
    persistChat(blocks as StoredBlock[]);
  }, [blocks, isStreaming, persistChat]);

  // Turno en curso: Android mata el proceso al pasar a segundo plano y con
  // un modelo de varios GB mapeado somos el candidato obvio. Irse a segundo
  // plano es el último aviso, así que ahí se fuerza la escritura aunque el
  // intervalo del hook no haya vencido.
  const persistPartial = llm.persistPartial;
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' || !streamingRef.current) {
        return;
      }
      persistPartial(
        blocksRef.current as StoredBlock[],
        liveRef.current.text,
        liveRef.current.reasoning,
        true,
      );
    });
    return () => sub.remove();
  }, [persistPartial]);

  /* ─── Cronómetro de generación ─── */

  useEffect(() => {
    if (!isStreaming) {
      return;
    }
    const iv = setInterval(() => {
      if (startedAtRef.current === 0) {
        // Aún evaluando el prompt: no hay generación que medir.
        setWaiting((Date.now() - sentAtRef.current) / 1000);
        return;
      }
      setElapsed((Date.now() - startedAtRef.current) / 1000);
    }, 100);
    return () => clearInterval(iv);
  }, [isStreaming]);

  /* ─── React to status transitions ─── */

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = llm.status;

    // Model finished loading
    if (prev === 'loading' && llm.status === 'ready') {
      setBlocks(p => [
        ...p,
        {
          id: nextId('sys'),
          kind: 'system',
          text: loadedText({
            modelName: llm.modelName,
            gpuEnabled: llm.gpuEnabled,
            gpuError: llm.gpuError,
            localRuntime: llm.localRuntime,
            acceptsImages: llm.acceptsImages,
            visionError: llm.visionError,
          }),
          level: 'success',
          loaded: loadedModel({
            modelName: llm.modelName,
            gpuEnabled: llm.gpuEnabled,
            localRuntime: llm.localRuntime,
          }),
          notes: loadNotes({
            gpuEnabled: llm.gpuEnabled,
            gpuError: llm.gpuError,
            visionError: llm.visionError,
          }),
        },
        ...(llm.reducedLoad
          ? [
              {
                id: nextId('sys'),
                kind: 'system' as const,
                text: reducedLoadText(llm.localRuntime),
                level: 'info' as const,
                model: true,
              },
            ]
          : []),
        ...(llm.memoryWarning
          ? [
              {
                id: nextId('sys'),
                kind: 'system' as const,
                text: memoryWarningText(llm.memoryWarning),
                level: 'info' as const,
                model: true,
              },
            ]
          : []),
      ]);
    }

    // Error occurred
    if (llm.status === 'error' && llm.error && prev !== 'error') {
      setBlocks(p => [
        ...p,
        {id: nextId('sys'), kind: 'system', text: llm.error!, level: 'error'},
      ]);
    }
  }, [
    llm.status,
    llm.error,
    llm.modelName,
    llm.gpuEnabled,
    llm.gpuError,
    llm.localRuntime,
    llm.acceptsImages,
    llm.visionError,
    llm.reducedLoad,
    llm.memoryWarning,
  ]);

  /* ─── Aviso de modelo remoto ─── */

  // Pasar a un remoto no carga nada, así que no hay transición de carga que
  // lo anuncie. Se deja dicho en el transcript, en el punto exacto: a partir
  // de aquí, cada turno sale del dispositivo.
  const active = llm.activeModel;
  const activeKey =
    active?.kind === 'remote'
      ? `remote:${active.providerId}:${active.model}`
      : active?.kind === 'local'
      ? `local:${active.path}`
      : null;
  const providerName = llm.activeProvider?.name ?? null;
  const prevActiveKeyRef = useRef(activeKey);
  useEffect(() => {
    if (prevActiveKeyRef.current === activeKey) {
      return;
    }
    prevActiveKeyRef.current = activeKey;
    if (active?.kind !== 'remote') {
      return;
    }
    setBlocks(p => [
      ...p,
      {
        id: nextId('sys'),
        kind: 'system',
        text: tr('chat.modelo_remoto_la_conversacion_sale', {proveedor: providerName ?? tr('comun.proveedor'), modelo: displayModelId(active.model)}),
        level: 'info',
        model: true,
      },
    ]);
    // Solo el cambio de modelo dispara el aviso; el resto va en la clave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  /* ─── Aviso de recorte de historial ─── */

  const seenDropRef = useRef(0);
  useEffect(() => {
    if (llm.droppedTurns <= seenDropRef.current) {
      return;
    }
    const dropped = llm.droppedTurns - seenDropRef.current;
    seenDropRef.current = llm.droppedTurns;
    // Perder turnos en silencio es lo que hacía que el modelo olvidara el
    // código que acababa de escribir. Queda dicho en el transcript.
    setBlocks(p => [
      ...p,
      {
        id: nextId('sys'),
        kind: 'system',
        text:
          dropped === 1
            ? tr('chat.historial_recortado_1_mensaje_antiguo')
            : tr('chat.historial_recortado_mensajes_antiguos_salieron', {n: dropped}),
        level: 'info',
      },
    ]);
  }, [llm.droppedTurns]);

  /* ─── Aviso de modelo soltado en segundo plano ─── */

  const seenStopRef = useRef(llm.stoppedInBackground);
  useEffect(() => {
    if (llm.stoppedInBackground <= seenStopRef.current) {
      return;
    }
    seenStopRef.current = llm.stoppedInBackground;
    // Solo pasa con «mantener vivo» apagado, que es una decisión del usuario.
    // Aun así la respuesta se paró sola: queda dicho por qué.
    setBlocks(p => [
      ...p,
      {
        id: nextId('sys'),
        kind: 'system',
        text: tr('chat.generacion_detenida_el_modelo_se'),
        level: 'info',
      },
    ]);
  }, [llm.stoppedInBackground]);

  /* ─── Nueva conversación ─── */

  // Sin confirmación: ya no borra nada. La conversación abierta queda
  // guardada en el historial y esto solo abre una en blanco.
  /* ─── Cambio de conversación ─── */

  // El hook es quien decide qué conversación está abierta; la pantalla recoge
  // su transcript cuando cambia, venga de «nueva» o del historial.
  const version = llm.conversationVersion;
  const currentBlocks = llm.currentBlocks;
  const firstVersionRef = useRef(true);
  useEffect(() => {
    if (firstVersionRef.current) {
      firstVersionRef.current = false;
      return;
    }
    const restored = currentBlocks() as Block[];
    loadedRef.current = restored;
    setBlocks(restored);
    idRef.current = highestId(restored);
    setStreamText('');
    setStreamReasoning('');
    liveRef.current = {text: '', reasoning: ''};
    seenDropRef.current = 0;
    atBottomRef.current = true;
    setPinned(true);
    setPending(false);
  }, [version, currentBlocks]);

  /* ─── Send message ─── */

  // Editar: el id del mensaje del usuario que se está reescribiendo.
  const [editing, setEditing] = useState<string | null>(null);

  /**
   * Un turno nuevo detrás de `base`: el bloque del usuario, la petición al
   * motor y lo que vaya llegando. Lo usan enviar, editar y regenerar.
   */
  const startTurn = useCallback(
    (base: Block[], text: string, images?: string[], files?: FileRef[]) => {
    const userId = nextId('u');
    const asked: Block[] = [
      ...base,
      {id: userId, kind: 'user', text, ...(images ? {images} : {}), ...(files ? {files} : {})},
    ];
    setAttachment(null);
    setDoc(null);
    setBlocks(asked);
    setStreamText('');
    setStreamReasoning('');
    setTokenCount(0);
    setElapsed(0);
    setWaiting(0);
    startedAtRef.current = 0;
    sentAtRef.current = Date.now();
    liveRef.current = {text: '', reasoning: ''};
    streamingRef.current = true;
    setIsStreaming(true);

    let reasoning = '';
    const turn = llm.sendMessage(
      text,
      token => {
        if (isSearchNotice(token)) {
          // Lo que venga después es otra lectura: el cronómetro vuelve a
          // esperar al primer token del modelo.
          startedAtRef.current = 0;
          sentAtRef.current = Date.now();
          setTokenCount(0);
          setElapsed(0);
          setWaiting(0);
        } else {
          if (startedAtRef.current === 0) {
            startedAtRef.current = Date.now();
          }
          setTokenCount(prev => prev + 1);
        }
        liveRef.current.text += token;
        setStreamText(prev => prev + token);
        // El hook se autolimita: esto NO escribe en disco por token.
        persistPartial(
          asked as StoredBlock[],
          liveRef.current.text,
          liveRef.current.reasoning,
        );
      },
      undefined,
      accumulated => {
        // Llega acumulado, no en deltas: se sustituye, no se concatena.
        reasoning = accumulated;
        liveRef.current.reasoning = accumulated;
        setStreamReasoning(accumulated);
      },
      images,
      userId,
      files,
    );

    // La pregunta se guarda ya, sin esperar al primer token: evaluar el
    // prompt puede llevar segundos y ahí es donde el sistema mata. El hook
    // ya la tiene en su contexto, porque sendMessage la apunta antes de
    // pedir la completion. Se pasa `liveRef` y no cadenas vacías porque el
    // primer token puede haber entrado ya, y no se va a tirar.
    persistPartial(
      asked as StoredBlock[],
      liveRef.current.text,
      liveRef.current.reasoning,
      true,
    );

    turn
      .then(fullText => {
        const stats = llm.turnStats();
        const sources = llm.turnSources();
        console.info(turnLogLine(llm.modelName, stats, sources, fullText));
        setIsStreaming(false);
        setStreamText('');
        setStreamReasoning('');
        setTokenCount(0);
        setBlocks(prev => [
          ...prev,
          ...(reasoning
            ? [
                {
                  id: nextId('r'),
                  kind: 'reasoning' as const,
                  text: reasoning,
                },
              ]
            : []),
          ...(fullText
            ? [
                {
                  id: nextId('t'),
                  kind: 'text' as const,
                  text: fullText,
                  ...(stats ? {stats} : {}),
                  ...(sources ? {sources} : {}),
                  ...(llm.acceptsImages && llm.modelName
                    ? {imagesModel: llm.modelName}
                    : {}),
                },
              ]
            : []),
        ]);
      })
      .catch(err => {
        console.warn(`[turno] ${llm.modelName ?? 'sin modelo'} · error: ${err?.message ?? err}`);
        setIsStreaming(false);
        setStreamText('');
        setStreamReasoning('');
        setTokenCount(0);
        setBlocks(prev => [
          ...prev,
          {
            id: nextId('sys'),
            kind: 'system',
            text: err?.message || tr('chat.error_durante_la_generacion'),
            level: 'error',
          },
        ]);
      });
    },
    [llm, persistPartial],
  );

  /**
   * Quita del historial del modelo el turno de `blocks[index]` y los que
   * siguen, y devuelve lo que queda en pantalla: lo de antes, más los avisos
   * de modelo que había después.
   */
  const rewindFrom = useCallback(
    (index: number): Block[] => {
      const isUser = (b: Block): b is Extract<Block, {kind: 'user'}> =>
        b.kind === 'user';
      const turns = blocks
        .slice(index)
        .filter(isUser)
        .map(b => ({id: b.id, text: b.text}));
      const previous = blocks.slice(0, index).filter(isUser).pop();
      llm.rewindTo(
        turns,
        previous ? {id: previous.id, text: previous.text} : undefined,
      );
      return [...blocks.slice(0, index), ...blocks.slice(index).filter(isModelNotice)];
    },
    [blocks, llm],
  );

  /** Sale el turno con el documento ya decidido: el cuadro se vacía aquí. */
  const sendDocument = useCallback(
    (base: Block[], text: string, file: FileRef) => {
      composerRef.current?.setText('');
      setEditing(null);
      startTurn(base, text, undefined, [file]);
    },
    [startTurn],
  );

  /** Resume por partes con completions aparte y después pregunta con el resumen. */
  const summarizeAndSend = useCallback(
    async (base: Block[], text: string, file: FileRef, room: number) => {
      const progressId = nextId('sys');
      const show = (line: string, level: 'info' | 'error' = 'info') =>
        setBlocks(prev => [
          ...prev.filter(b => b.id !== progressId),
          {id: progressId, kind: 'system', text: line, level},
        ]);
      composerRef.current?.setText('');
      setDoc(null);
      // El cronómetro cuenta desde aquí: con sentAtRef en 0 mostraba los
      // segundos desde 1970 («leyendo · 1800000000 s»).
      setStreamText('');
      setTokenCount(0);
      setWaiting(0);
      startedAtRef.current = 0;
      sentAtRef.current = Date.now();
      streamingRef.current = true;
      setIsStreaming(true);
      try {
        const summary = await summarizeInParts(
          file,
          room,
          request => latestRef.current.llm.completeAside(request),
          (part, total) => show(tr('chat.resumiendo_parte_de', {nombre: file.name, parte: part, total})),
        );
        streamingRef.current = false;
        setIsStreaming(false);
        startTurn(base, text, undefined, [summary]);
      } catch (err) {
        streamingRef.current = false;
        setIsStreaming(false);
        // El documento y la pregunta vuelven al cuadro para intentarlo de otra forma.
        setDoc(file);
        composerRef.current?.setText(text === fileOnlyPrompt() ? '' : text);
        show(
          err instanceof SummaryCancelled
            ? tr('chat.resumen_de_cancelado', {nombre: file.name})
            : tr('chat.no_se_pudo_resumir', {nombre: file.name, motivo: (err as Error)?.message ?? err}),
          err instanceof SummaryCancelled ? 'info' : 'error',
        );
      }
    },
    [startTurn],
  );

  /**
   * True si el documento puede salir ya. Si no, abre el aviso que toque y
   * devuelve false: lo que elija el usuario manda el turno después.
   */
  const checkDocument = useCallback(
    (file: FileRef, text: string, base: Block[], allowed = false): boolean => {
      const provider = llm.activeProvider;
      if (provider && !allowed && !loadDocsRemote()) {
        Alert.alert(tr('chat.mandar_el_documento_a', {nombre: provider.name}), remoteDocsWarning(), [
          {text: tr('comun.cancelar'), style: 'cancel'},
          {
            text: tr('comun.permitir'),
            onPress: () => {
              saveDocsRemote(true);
              if (checkDocument(file, text, base, true)) {
                sendDocument(base, text, file);
              }
            },
          },
        ]);
        return false;
      }
      const fit = misfit(file, llm.contextWindow ?? 0, llm.contextUsage?.used ?? 0);
      if (!fit) {
        return true;
      }
      const {need, room, parts} = fit;
      const local = !provider;
      Alert.alert(
        tr('chat.el_documento_no_cabe'),
        tr('chat.tiene_tokens_y_a_este', {nombre: file.name, necesita: formatTokens(need), quedan: formatTokens(room), total: formatTokens(llm.contextWindow ?? 0), partes: (local
            ? tr('chat.resumirlo_son_partes_en_el', {n: parts})
            : tr('chat.resumirlo_son_partes', {n: parts}))}),
        [
          loadProviders().length > 0
            ? {text: tr('chat.cambiar_de_modelo_2'), onPress: onOpenModels}
            : {text: tr('comun.cancelar'), style: 'cancel'},
          {text: tr('chat.resumir_por_partes'), onPress: () => summarizeAndSend(base, text, file, room)},
          {text: tr('chat.solo_el_comienzo_2'), onPress: () => sendDocument(base, text, headOnly(file, room))},
        ],
        {cancelable: true},
      );
      return false;
    },
    [llm.activeProvider, llm.contextWindow, llm.contextUsage, onOpenModels, sendDocument, summarizeAndSend],
  );

  // Devuelve si el texto se consumió, para que el cuadro sepa si vaciarse.
  const send = useCallback(
    (raw: string): boolean => {
      const typed = raw.trim();
      // Al editar, el mensaje conserva sus imágenes.
      const target = editing
        ? blocks.find(
            (b): b is Extract<Block, {kind: 'user'}> =>
              b.id === editing && b.kind === 'user',
          )
        : undefined;
      const images =
        target?.images ?? (attachment ? [attachment] : undefined);
      const files = target?.files ?? (doc ? [doc] : undefined);
      if (!typed && !images && !files) {
        return false;
      }
      const text = typed || (files ? fileOnlyPrompt() : imageOnlyPrompt());

      // /model command → open picker
      if (text.toLowerCase() === '/model') {
        llm.pickAndLoadModel();
        return true;
      }

      // /ajedrez o /chess: no está en ningún menú a propósito.
      if (CHESS_COMMANDS.includes(text.toLowerCase()) && onOpenChess) {
        onOpenChess();
        return true;
      }

      if (llm.status !== 'ready') {
        return false;
      }

      if (target) {
        setEditing(null);
        startTurn(rewindFrom(blocks.indexOf(target)), text, images, files);
        return true;
      }
      // Un documento recién adjuntado: permiso si va a un remoto, y si no
      // cabe, el usuario elige. Mientras, el texto se queda en el cuadro.
      if (doc && !checkDocument(doc, text, blocks)) {
        return false;
      }
      setEditing(null);
      startTurn(blocks, text, images, files);
      return true;
    },
    [blocks, llm, onOpenChess, attachment, doc, editing, startTurn, rewindFrom, checkDocument],
  );

  /** Vuelve a pedir la última respuesta, con el mismo mensaje y el modelo de ahora. */
  const regenerate = useCallback(() => {
    if (llm.status !== 'ready' || streamingRef.current) {
      return;
    }
    let index = -1;
    blocks.forEach((b, i) => {
      if (b.kind === 'user') {
        index = i;
      }
    });
    const target = blocks[index];
    if (target?.kind !== 'user') {
      return;
    }
    setEditing(null);
    startTurn(rewindFrom(index), target.text, target.images, target.files);
  }, [blocks, llm, startTurn, rewindFrom]);

  /** Mantener pulsado un mensaje del usuario: editar o copiar. */
  const userOptions = useCallback(
    (id: string) => {
      const index = blocks.findIndex(b => b.id === id);
      const target = blocks[index];
      if (target?.kind !== 'user') {
        return;
      }
      const canEdit = llm.status === 'ready' && !streamingRef.current;
      const startEdit = () => {
        setEditing(id);
        composerRef.current?.setText(target.text);
        composerRef.current?.focus();
      };
      // Su propia respuesta se rehace; las de los turnos que vienen
      // después se pierden, y eso se pregunta antes.
      const later = blocks.slice(index + 1).filter(b => b.kind === 'user').length;
      const edit = () => {
        if (later === 0) {
          startEdit();
          return;
        }
        Alert.alert(
          tr('chat.editar_este_mensaje'),
          later === 1
            ? tr('chat.al_enviarlo_se_borra_tambien')
            : tr('chat.al_enviarlo_se_borra_tambien_la', {n: later}),
          [
            {text: tr('comun.cancelar'), style: 'cancel'},
            {text: tr('comun.editar'), onPress: startEdit},
          ],
        );
      };
      Alert.alert(tr('chat.tu_mensaje'), undefined, [
        {text: tr('comun.cancelar'), style: 'cancel'},
        {text: tr('comun.copiar'), onPress: () => copyText(target.text)},
        ...(canEdit ? [{text: tr('comun.editar'), onPress: edit}] : []),
      ]);
    },
    [blocks, llm.status],
  );

  // El cuadro de texto está memoizado: necesita callbacks que no cambien en
  // cada render. `send` y `llm` sí cambian (con cada token, el hook devuelve
  // un objeto nuevo), así que se leen a través de una ref.
  const latestRef = useRef({send, llm, regenerate, userOptions});
  latestRef.current = {send, llm, regenerate, userOptions};
  const handleSend = useCallback(
    (text: string) => latestRef.current.send(text),
    [],
  );
  const handleStop = useCallback(() => {
    latestRef.current.llm.stopGeneration();
  }, []);
  const handleCancelEdit = useCallback(() => setEditing(null), []);

  // Las acciones de los mensajes, estables: solo cambia `canAct`.
  const canAct = llm.status === 'ready' && !isStreaming;
  const turnActions = useMemo<TurnActions>(
    () => ({
      canAct,
      onUserOptions: id => latestRef.current.userOptions(id),
      onRegenerate: () => latestRef.current.regenerate(),
    }),
    [canAct],
  );

  // La última respuesta, si cierra la conversación: la única que se regenera.
  const lastAnswerId = useMemo(() => {
    const last = [...blocks].reverse().find(b => b.kind === 'user' || b.kind === 'text');
    return last?.kind === 'text' && !last.partial ? last.id : null;
  }, [blocks]);
  const attachFailed = useCallback(
    (text: string) =>
      setBlocks(prev => [
        ...prev,
        {
          id: nextId('sys'),
          kind: 'system',
          text,
          level: 'error',
        },
      ]),
    [],
  );
  const attachImage = useCallback(() => {
    pickImage()
      .then(path => {
        if (path) {
          setDoc(null);
          setAttachment(path);
        }
      })
      .catch(err => attachFailed(tr('chat.no_se_pudo_abrir_la', {motivo: err?.message ?? err})));
  }, [attachFailed]);
  const attachDocument = useCallback(() => {
    pickDocument()
      .then(file => {
        if (file) {
          setAttachment(null);
          setDoc(file);
        }
      })
      .catch(err => attachFailed(tr('chat.no_se_pudo_abrir_el', {motivo: err?.message ?? err})));
  }, [attachFailed]);
  // Un adjunto por mensaje. Con un modelo que no lee imágenes, solo documentos.
  const handleAttach = useCallback(() => {
    if (!llm.acceptsImages) {
      attachDocument();
      return;
    }
    Alert.alert(tr('chat.adjuntar'), undefined, [
      {text: tr('comun.cancelar'), style: 'cancel'},
      {text: tr('comun.documento'), onPress: attachDocument},
      {text: tr('chat.imagen'), onPress: attachImage},
    ]);
  }, [llm.acceptsImages, attachDocument, attachImage]);
  const clearAttachment = useCallback(() => setAttachment(null), []);
  const clearDoc = useCallback(() => setDoc(null), []);
  // Un modelo que no lee imágenes no puede recibir la que quedó elegida.
  useEffect(() => {
    if (!llm.acceptsImages) {
      setAttachment(null);
    }
  }, [llm.acceptsImages]);
  const composerRef = useRef<ComposerHandle>(null);
  useEffect(() => {
    if (!shared) {
      return;
    }
    // Lo que ya estaba escrito se queda: lo compartido va debajo.
    composerRef.current?.setText(current =>
      current.trim() ? `${current.trimEnd()}\n\n${shared.text}` : shared.text,
    );
    composerRef.current?.focus();
  }, [shared]);

  /* ─── Derived ─── */

  const heat = useHeat(
    llm.activeModel?.kind === 'local' && (llm.status === 'ready' || llm.status === 'generating'),
  );

  const showEmptyState =
    blocks.length === 0 && !isStreaming && llm.status !== 'loading';

  // Android cerró la app por memoria y el arranque no recargó solo. Recarga
  // el usuario, después de cerrar apps; antes se vuelve a mirar si cabe.
  const memoryExit = llm.status === 'idle' ? llm.memoryExit : null;
  const reloadAfterMemoryExit = useCallback(() => {
    const target = llm.memoryExit;
    if (!target) {
      return;
    }
    confirmLoad(llm, target, options => {
      if (options) {
        llm.loadModelByPath(target.path, target.name, options);
      } else {
        llm.loadModelByPath(target.path, target.name);
      }
    });
  }, [llm]);

  // El último modelo es un .litertlm grande sin CPU ni GPU elegidas: el
  // arranque no lo cargó y elige el usuario (ver gpuChoice).
  const gpuChoice = llm.status === 'idle' ? llm.gpuChoice : null;
  const loadGpuChoice = useCallback(
    (cpu: boolean) => {
      const target = llm.gpuChoice;
      if (target) {
        llm.loadModelByPath(target.path, target.name, {cpu});
      }
    },
    [llm],
  );

  const rate = elapsed > 0 ? tokenCount / elapsed : 0;
  // En remoto cada aviso del stream no es un token (Gemini manda trozos
  // grandes): contarlos daría una velocidad inventada. Solo el cronómetro.
  const remote = llm.activeModel?.kind === 'remote';
  // Antes del primer token el modelo está leyendo el mensaje: «0 tok/s» ahí
  // parecía que no avanzaba.
  const liveMetrics =
    tokenCount === 0
      ? `${remote ? tr('chat.esperando') : tr('chat.leyendo')} · ${waiting.toFixed(1)} s`
      : [
          ...(remote ? [] : [`${formatRate(rate)} tok/s`]),
          `${elapsed.toFixed(1)} s`,
        ].join(' · ');
  // «En este equipo» es una afirmación de privacidad: con un remoto es falsa,
  // y lo que hay que decir es adónde va lo que se escribe.
  const remoteProvider = remote
    ? llm.activeProvider?.name ?? tr('chat.un_proveedor')
    : null;


  // Qué respuestas se pidieron como archivo: las que siguen a un mensaje que lo pide.
  const askedFor = useMemo(() => {
    const map = new Map<string, AnswerFormat>();
    let asked: AnswerFormat | null = null;
    for (const b of blocks) {
      if (b.kind === 'user') {
        asked = fileRequest(b.text);
      } else if (b.kind === 'text' && asked) {
        map.set(b.id, asked);
      }
    }
    return map;
  }, [blocks]);

  const usage = llm.contextUsage;
  const contextLabel =
    usage !== null && usage.total > 0 && usage.used / usage.total > CONTEXT_WARN
      ? `${formatTokens(usage.used)} / ${formatTokens(usage.total)}`
      : null;

  /* ─── Render ─── */

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      {/*
        Fondo elegido en Ajustes: a pantalla completa, con un velo del color
        del tema encima para que el texto se siga leyendo.
      */}
      {wallpaper ? (
        <View style={s.layer} pointerEvents="none">
          <Image
            testID="wallpaper"
            source={{uri: imageUri(wallpaper.path)}}
            style={s.layer}
            resizeMode="cover"
            resizeMethod="resize"
          />
          <View style={[s.layer, s.veil, {opacity: wallpaper.veil}]} />
        </View>
      ) : null}

      {/*
        También en Android hace falta `padding`. Con targetSdk 36 el sistema
        impone edge-to-edge, la ventana ya no se redimensiona sola y
        `adjustResize` del manifiesto deja de tapar el hueco: el teclado se
        comía la fila de entrada. React Native informa del alto del teclado ya
        descontadas las barras del sistema, que es justo lo que este padding
        necesita.
      */}
      <KeyboardAvoidingView style={s.fill} behavior="padding">
        {/* ── Cabecera ── */}
        <View style={s.header}>
          <Pressable
            testID="open-history"
            onPress={onOpenHistory}
            accessibilityRole="button"
            accessibilityLabel={tr('chat.abrir_menu')}
            style={s.robotButton}>
            <Robot tint={theme.robot} />
          </Pressable>
          {/* El modelo se elige abajo, junto al cuadro de texto. */}
          <View style={s.headerCenter} />
          <Pressable
            testID="open-settings"
            onPress={onOpenSettings}
            accessibilityRole="button"
            accessibilityLabel={tr('chat.ajustes')}
            style={s.headerButton}>
            <Icon name="sliders" size={icon.settings} tint={theme.text.primary} />
          </Pressable>
        </View>
        <ThemeBand theme={theme} style={s.band} />

        {/* ── Cuerpo ── */}
        <View style={s.fill}>
          {/* Decoraciones: detrás de los mensajes; al acomodarlas, encima. */}
          {decor.length && !arranging ? (
            <DecorLayer decor={decor} arranging={false} onClose={closeArrange} />
          ) : null}
          {showEmptyState ? (
            // Con el teclado abierto no cabe entero: desplaza en vez de
            // derramarse por encima de la cabecera.
            <ScrollView
              style={s.fill}
              contentContainerStyle={s.empty}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={s.logo}>
                <Icon
                  name="crosshair"
                  size={icon.logo}
                  tint={theme.accent.on}
                />
              </View>
              <Text style={s.greeting}>{tr('chat.en_que_te_ayudo')}</Text>
              <Text style={s.emptyNote}>
                {remoteProvider
                  ? tr('chat.lo_que_escribas_se_envia', {proveedor: remoteProvider})
                  : llm.modelName
                  ? tr('chat.modelo_listo_corre_en_tu')
                  : tr('chat.elige_un_modelo_abajo_para')}
              </Text>
            </ScrollView>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={s.fill}
              contentContainerStyle={s.stream}
              keyboardShouldPersistTaps="handled"
              onScroll={onScroll}
              onScrollBeginDrag={onUserScrollStart}
              onScrollEndDrag={onUserDragEnd}
              onMomentumScrollBegin={onMomentumStart}
              onMomentumScrollEnd={onUserScrollEnd}
              scrollEventThrottle={SETTLE_MS}
              showsVerticalScrollIndicator={false}>
              <TurnActionsContext.Provider value={turnActions}>
                {blocks.map(b => (
                  <RenderBlock
                    key={b.id}
                    block={b}
                    last={b.id === lastAnswerId}
                    asked={askedFor.get(b.id)}
                  />
                ))}
              </TurnActionsContext.Provider>
              {isStreaming && streamReasoning !== '' && (
                <ReasoningBlock text={streamReasoning} live />
              )}
              {isStreaming && (
                <ModelBlock text={streamText} cursor metrics={liveMetrics} />
              )}
              {llm.status === 'loading' && (
                <View style={[s.turn, s.gutter]}>
                  <Text style={s.system} numberOfLines={1}>
                    {tr('chat.cargando', {modelo: llm.modelName, progreso: isLiteRtModel(llm.modelName ?? '') ? '…' : ` · ${llm.loadProgress}%`})}
                  </Text>
                </View>
              )}
            </ScrollView>
          )}

          {/* ── Contenido nuevo mientras se lee más arriba ── */}
          {!pinned && pending && (
            <View style={s.jumpWrap} pointerEvents="box-none">
              <Pressable
                testID="jump-to-end"
                onPress={jumpToEnd}
                hitSlop={BUTTON_SLOP}
                accessibilityRole="button"
                style={({pressed}) => [s.jump, pressed && s.jumpPressed]}>
                <Icon
                  name="arrowDown"
                  size={icon.chevron}
                  tint={theme.text.secondary}
                />
                <Text style={s.jumpText}>{tr('chat.hay_contenido_nuevo_abajo')}</Text>
              </Pressable>
            </View>
          )}
          {arranging ? (
            <DecorLayer decor={decor} arranging onClose={closeArrange} />
          ) : null}
        </View>

        {/* ── Sugerencias para empezar ── */}
        {showEmptyState && (
          <ScrollView
            horizontal
            style={s.suggestions}
            contentContainerStyle={s.suggestionsRow}
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}>
            {starters().map(starter => (
              <Pressable
                key={starter}
                onPress={() => composerRef.current?.setText(starter)}
                accessibilityRole="button"
                style={({pressed}) => [
                  s.suggestion,
                  pressed && s.suggestionPressed,
                ]}>
                <Text style={s.suggestionTitle}>{starter}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {/* ── Cierre por memoria: no se recargó solo ── */}
        {memoryExit && (
          <View testID="memory-exit" style={s.memoryExit}>
            <Text style={s.systemError}>{memoryDeathText(memoryExit.name)}</Text>
            <Pressable
              testID="memory-exit-reload"
              onPress={reloadAfterMemoryExit}
              accessibilityRole="button"
              style={({pressed}) => [
                s.suggestion,
                pressed && s.suggestionPressed,
              ]}>
              <Text style={s.suggestionTitle}>{tr('chat.recargar')}</Text>
            </Pressable>
          </View>
        )}

        {/* ── Modelo grande en GPU: el arranque pregunta antes de cargar ── */}
        {gpuChoice && (
          <View testID="gpu-choice" style={s.memoryExit}>
            <Text style={s.systemError}>
              {`${gpuChoice.name}: ${gpuStrainText(gpuChoice.needBytes, gpuChoice.gpuOnly)}`}
            </Text>
            {(gpuChoice.gpuOnly ? [false] : [true, false]).map(cpu => (
              <Pressable
                key={cpu ? 'cpu' : 'gpu'}
                testID={cpu ? 'gpu-choice-cpu' : 'gpu-choice-gpu'}
                onPress={() => loadGpuChoice(cpu)}
                accessibilityRole="button"
                style={({pressed}) => [
                  s.suggestion,
                  pressed && s.suggestionPressed,
                ]}>
                <Text style={s.suggestionTitle}>
                  {cpu ? tr('comun.cargar_en_cpu') : gpuChoice.gpuOnly ? tr('chat.cargar') : tr('comun.gpu_igual')}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* ── Cuadro de texto ── (al acomodar, quieto: el área no cambia) */}
        <View pointerEvents={arranging ? 'none' : 'auto'}>
        <Composer
          ref={composerRef}
          placeholder={getPlaceholder(llm.status)}
          editable={!llm.isInputBlocked}
          ready={llm.status === 'ready'}
          streaming={isStreaming}
          onSend={handleSend}
          onStop={handleStop}
          contextLabel={contextLabel}
          heat={heat}
          canAttach
          modelLabel={modelLabel(llm.modelName)}
          onOpenModels={onOpenModels}
          attachment={attachment}
          onAttach={handleAttach}
          onClearAttachment={clearAttachment}
          document={doc ? fileLabel(doc) : null}
          onClearDocument={clearDoc}
          editing={editing !== null}
          onCancelEdit={handleCancelEdit}
          bottomPad={
            (keyboardUp ? 0 : insets.bottom) + layout.composer.marginBottom
          }
        />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Estilos ─── */

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
    layer: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0},
    veil: {backgroundColor: t.bg.app},

    fill: {flex: 1},

    /* Cabecera */
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: layout.header.padY,
      paddingHorizontal: layout.header.padX,
    },
    band: {marginHorizontal: space.screen},
    robotButton: {
      width: layout.robot.touch,
      height: layout.robot.touch,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerButton: {
      width: space.touch,
      height: space.touch,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerCenter: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: layout.header.titleGap,
      minHeight: space.touch,
    },
    title: {...type.headerTitle, color: t.text.primary, flexShrink: 1},

    /* Mensajes */
    stream: {paddingTop: space.message, paddingBottom: space.message},
    turn: {marginBottom: space.message},
    gutter: {paddingHorizontal: space.screen},
    userRow: {paddingHorizontal: space.screen, alignItems: 'flex-end'},
    bubble: {
      maxWidth: layout.bubble.maxWidth,
      backgroundColor: t.bg.userBubble,
      borderRadius: t.radii.userBubble,
      paddingVertical: layout.bubble.padY,
      paddingHorizontal: layout.bubble.padX,
    },
    bubbleText: {...type.input, color: t.bubbleText},
    fileCard: {
      marginBottom: layout.composer.rowGap,
      maxWidth: layout.bubble.maxWidth,
      borderRadius: t.radii.userBubble,
      borderWidth: hairline,
      borderColor: t.bg.userBubble,
      paddingVertical: layout.fileCard.padY,
      paddingHorizontal: layout.fileCard.padX,
    },
    fileCardText: {...type.label, color: t.text.secondary},
    exportCard: {
      alignSelf: 'flex-start',
      marginTop: layout.composer.rowGap,
      borderRadius: t.radii.userBubble,
      borderWidth: hairline,
      borderColor: t.bg.userBubble,
      paddingVertical: layout.fileCard.padY,
      paddingHorizontal: layout.fileCard.padX,
    },
    userImage: {
      marginBottom: layout.composer.rowGap,
      width: layout.attachment.image,
      height: layout.attachment.image,
      borderRadius: t.radii.userBubble,
      backgroundColor: t.bg.userBubble,
    },
    body: {...type.body, color: t.text.primary},
    note: {...type.label, color: t.text.tertiary},
    source: {...type.label, color: t.text.secondary},
    sourcePressed: {color: t.text.primary},
    caret: {color: t.text.primary},
    actionGroup: {flexDirection: 'row', alignItems: 'center'},
    actionHit: {
      width: layout.action.hit,
      height: layout.action.hit,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: layout.action.hit,
      paddingLeft: space.screen - COPY_INSET,
      paddingRight: space.screen,
    },
    speedPill: {
      height: layout.pill.height,
      justifyContent: 'center',
      paddingHorizontal: layout.pill.padX,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.pill,
      marginLeft: 'auto',
    },
    speedText: {...type.mono, color: t.text.tertiary},
    statsCard: {
      alignSelf: 'flex-end',
      marginRight: space.screen,
      paddingVertical: layout.statsCard.padY,
      paddingHorizontal: layout.statsCard.padX,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.chip,
    },
    statsText: {...type.mono, color: t.text.secondary},
    loadedWrap: {alignItems: 'center', gap: layout.pill.gap},
    loadedPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: layout.pill.gap,
      maxWidth: '100%',
      paddingVertical: layout.pill.padY,
      paddingHorizontal: layout.pill.padX,
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.pill,
    },
    loadedDot: {
      width: layout.pill.dot,
      height: layout.pill.dot,
      borderRadius: t.radii.pill,
      backgroundColor: t.success,
    },
    loadedText: {...type.label, color: t.text.secondary, flexShrink: 1},
    metrics: {
      ...type.mono,
      color: t.text.tertiary,
      marginLeft: 'auto',
      flexShrink: 1,
      textAlign: 'right',
    },

    /* Razonamiento */
    reasoningHead: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: layout.reasoning.gap,
      minHeight: space.touch,
      paddingHorizontal: space.screen,
    },
    reasoningLabel: {...type.secondary, color: t.text.secondary},
    reasoningText: {
      ...type.secondary,
      color: t.text.secondary,
      marginTop: layout.reasoning.textTop,
    },

    /* Sistema */
    system: {...type.label, color: t.text.tertiary, textAlign: 'center'},
    systemError: {
      ...type.label,
      color: t.text.secondary,
      textAlign: 'center',
    },

    /* Estado vacío */
    empty: {
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: space.screen,
    },
    logo: {
      width: layout.empty.logo,
      height: layout.empty.logo,
      borderRadius: radius.logo,
      backgroundColor: t.accent.fill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    greeting: {
      ...type.greeting,
      color: t.text.primary,
      textAlign: 'center',
      marginTop: layout.empty.greetingGap + type.greeting.marginTop,
    },
    emptyNote: {
      ...type.secondary,
      color: t.text.secondary,
      textAlign: 'center',
      marginTop: layout.empty.noteGap,
    },

    /* Sugerencias */
    suggestions: {flexGrow: 0},
    suggestionsRow: {
      gap: space.card,
      paddingHorizontal: layout.composer.marginX,
      paddingBottom: space.card,
    },
    suggestion: {
      backgroundColor: t.bg.card,
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: t.radii.chip,
      paddingVertical: layout.suggestion.padY,
      paddingHorizontal: layout.suggestion.padX,
      justifyContent: 'center',
      minHeight: space.touch,
    },
    suggestionPressed: {backgroundColor: t.bg.input},
    suggestionTitle: {...type.suggestion, color: t.text.primary},

    /* Cierre por memoria */
    memoryExit: {
      alignItems: 'center',
      gap: layout.jump.gap,
      paddingHorizontal: space.screen,
      paddingBottom: space.message,
    },

    /* Contenido nuevo abajo */
    jumpWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: layout.jump.bottom,
      alignItems: 'center',
    },
    jump: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: layout.jump.gap,
      minHeight: layout.composer.button,
      paddingHorizontal: layout.jump.padX,
      borderRadius: t.radii.pill,
      backgroundColor: t.bg.input,
      borderWidth: hairline,
      borderColor: t.border.subtle,
    },
    jumpPressed: {backgroundColor: t.bg.userBubble},
    jumpText: {...type.label, color: t.text.secondary},
  });
