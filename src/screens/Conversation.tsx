import React, {useState, useRef, useEffect, useCallback} from 'react';
import {
  Alert,
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  Pressable,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ModelStatus, UseLlamaModel} from '../hooks/useLlamaModel';
import type {StoredBlock} from '../lib/storage';
import {splitSegments} from '../lib/segments';
import CodeBlock from '../components/CodeBlock';
import {color, hairline, metric, space, type} from '../theme';

const r = space.rhythm;

/* ─── Block types ─── */

type Block =
  | {id: string; kind: 'user'; text: string}
  | {id: string; kind: 'text'; text: string}
  | {id: string; kind: 'reasoning'; text: string}
  | {id: string; kind: 'system'; text: string; level: 'info' | 'error' | 'success'};

/** Arranques sugeridos del estado vacío. */
const STARTERS = [
  'Explícame este trozo de código',
  'Resume un archivo del dispositivo',
  'Reescribe esto en un tono seco',
];

/* ─── Piezas ─── */

/** Etiqueta de sección: TÚ, MODELO, SISTEMA. */
function Label({children}: {children: string}) {
  return <Text style={s.label}>{children}</Text>;
}

/** Turno del usuario: cita con trazo a la izquierda. */
function UserBlock({text}: {text: string}) {
  return (
    <View style={s.turn}>
      <Label>TÚ</Label>
      <View style={s.quote}>
        <Text style={s.body}>{text}</Text>
      </View>
    </View>
  );
}

/** Turno del modelo: prosa a sangría base, código a franja llena. */
function ModelBlock({text, cursor}: {text: string; cursor?: boolean}) {
  const segments = splitSegments(text);

  return (
    <View style={s.turn}>
      <Label>MODELO</Label>
      {segments.map((segment, i) =>
        segment.kind === 'code' ? (
          <CodeBlock key={i} lang={segment.lang} code={segment.code} />
        ) : (
          <Text key={i} style={[s.body, s.gutter]}>
            {segment.text}
            {cursor && i === segments.length - 1 ? <Caret /> : null}
          </Text>
        ),
      )}
      {cursor && segments.length === 0 ? (
        <Text style={[s.body, s.gutter]}>
          <Caret />
        </Text>
      ) : null}
    </View>
  );
}

/** Cursor de generación. Acento: estado vivo. */
function Caret() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const iv = setInterval(() => setOn(v => !v), 525);
    return () => clearInterval(iv);
  }, []);
  return <Text style={s.caret}>{on ? '▊' : ' '}</Text>;
}

/**
 * Razonamiento del modelo, colapsado.
 *
 * Va aparte de la respuesta porque no es la respuesta: es borrador. Se pliega
 * por defecto y no gasta acento, que está reservado al estado vivo. El
 * contador da la medida de lo que se está ocultando.
 */
function ReasoningBlock({text, live}: {text: string; live?: boolean}) {
  const [open, setOpen] = useState(false);
  const lines = text.trim().split('\n').length;

  return (
    <View style={s.turn}>
      <Pressable
        testID="reasoning-toggle"
        onPress={() => setOpen(v => !v)}
        hitSlop={r * 3}
        style={s.reasoningHead}>
        <Label>{live ? 'RAZONANDO' : 'RAZONAMIENTO'}</Label>
        <Text style={s.reasoningHint}>
          {open ? 'ocultar' : `${lines} líneas`}
        </Text>
      </Pressable>
      {open ? <Text style={[s.reasoningText, s.gutter]}>{text}</Text> : null}
    </View>
  );
}

/**
 * Aviso del sistema: modelo cargado, error de carga o de generación.
 *
 * El handoff no define bloque de sistema, así que reutiliza la etiqueta de
 * sección y el tono de metadatos. No hay color de error en la paleta y el
 * acento está reservado a estado vivo, así que el nivel se distingue por la
 * etiqueta, no por el color.
 */
function SystemBlock({text, level}: {text: string; level: string}) {
  return (
    <View style={s.turn}>
      <Label>{level === 'error' ? 'ERROR' : 'SISTEMA'}</Label>
      <Text style={[s.meta, s.gutter]}>{text}</Text>
    </View>
  );
}

function RenderBlock({block}: {block: Block}) {
  switch (block.kind) {
    case 'user':
      return <UserBlock text={block.text} />;
    case 'text':
      return <ModelBlock text={block.text} />;
    case 'reasoning':
      return <ReasoningBlock text={block.text} />;
    case 'system':
      return <SystemBlock text={block.text} level={block.level} />;
    default:
      return null;
  }
}

/** "3.2k / 32k" — miles con una decimal, como el artboard. */
function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function getPlaceholder(status: ModelStatus): string {
  switch (status) {
    case 'idle':
    case 'error':
      return 'carga un modelo para empezar';
    case 'picking':
      return 'seleccionando modelo';
    case 'loading':
      return 'cargando modelo en memoria';
    case 'generating':
      return 'generando respuesta';
    case 'ready':
      return 'escribe un mensaje';
  }
}

/* ─── Pantalla ─── */

export default function Conversation({
  llm,
  onOpenModels,
  onOpenSettings,
}: {
  llm: UseLlamaModel;
  onOpenModels: () => void;
  onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();

  // Transcript restaurado por el hook con una lectura sincrona de MMKV.
  const [blocks, setBlocks] = useState<Block[]>(
    () => llm.initialBlocks as Block[],
  );
  const [input, setInput] = useState('');

  // Streaming state (kept separate for performance — only StreamBlock re-renders per token)
  const [streamText, setStreamText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [tokenCount, setTokenCount] = useState(0);
  // Cronómetro del turno: el diseño muestra tok/s y segundos mientras genera,
  // y esos datos solo llegan del hook cuando la completion ya terminó.
  const [elapsed, setElapsed] = useState(0);
  // El cronómetro arranca en el PRIMER TOKEN, no al pulsar enviar: el prefill
  // del prompt son varios segundos sin generar nada, y meterlos en la división
  // daba 0 tok/s durante toda la respuesta.
  const startedAtRef = useRef(0);
  const [streamReasoning, setStreamReasoning] = useState('');

  const scrollRef = useRef<ScrollView | null>(null);
  const idRef = useRef(llm.initialBlocks.length);
  const prevStatusRef = useRef<ModelStatus>('idle');

  /* ─── Helpers ─── */

  function nextId(prefix: string) {
    idRef.current += 1;
    return `${prefix}-${idRef.current}`;
  }

  const scrollToEnd = useCallback(() => {
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({animated: true});
    }, 60);
  }, []);

  /* ─── Auto-scroll ─── */

  useEffect(() => {
    scrollToEnd();
  }, [blocks, streamText, llm.status, scrollToEnd]);

  /* ─── Persistencia ─── */

  // Se escribe al cerrar turno, nunca por token. El hook combina estos
  // bloques con messagesRef en una sola clave para que no se desincronicen.
  const persistChat = llm.persistChat;
  useEffect(() => {
    if (isStreaming) {
      return;
    }
    persistChat(blocks as StoredBlock[]);
  }, [blocks, isStreaming, persistChat]);

  /* ─── Cronómetro de generación ─── */

  useEffect(() => {
    if (!isStreaming) {
      return;
    }
    const iv = setInterval(() => {
      if (startedAtRef.current === 0) {
        return; // Aún evaluando el prompt: no hay generación que medir.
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
          text: `modelo cargado · ${llm.modelName}${llm.gpuEnabled ? ' · gpu' : ' · cpu'}`,
          level: 'success',
        },
      ]);
    }

    // Error occurred
    if (llm.status === 'error' && llm.error && prev !== 'error') {
      setBlocks(p => [
        ...p,
        {id: nextId('sys'), kind: 'system', text: llm.error!, level: 'error'},
      ]);
    }
  }, [llm.status, llm.error, llm.modelName, llm.gpuEnabled]);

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
        text: `historial recortado · ${dropped} ${
          dropped === 1 ? 'mensaje antiguo salió' : 'mensajes antiguos salieron'
        } del contexto`,
        level: 'info',
      },
    ]);
  }, [llm.droppedTurns]);

  /* ─── Nueva conversación ─── */

  const startNew = useCallback(() => {
    if (blocks.length === 0 && !llm.hasConversation()) {
      return;
    }
    Alert.alert(
      'nueva conversación',
      'Se borra el transcript y el contexto del modelo. El modelo cargado se queda.',
      [
        {text: 'cancelar', style: 'cancel'},
        {
          text: 'borrar',
          style: 'destructive',
          onPress: () => {
            llm.clearConversation();
            setBlocks([]);
            setStreamText('');
            setStreamReasoning('');
            seenDropRef.current = 0;
          },
        },
      ],
    );
  }, [blocks.length, llm]);

  /* ─── Send message ─── */

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text) {
        return;
      }

      // /model command → open picker
      if (text.toLowerCase() === '/model') {
        setInput('');
        llm.pickAndLoadModel();
        return;
      }

      if (llm.status !== 'ready') {
        return;
      }

      setInput('');
      setBlocks(prev => [...prev, {id: nextId('u'), kind: 'user', text}]);
      setStreamText('');
      setStreamReasoning('');
      setTokenCount(0);
      setElapsed(0);
      startedAtRef.current = 0;
      setIsStreaming(true);

      let reasoning = '';
      llm
        .sendMessage(
          text,
          token => {
            if (startedAtRef.current === 0) {
              startedAtRef.current = Date.now();
            }
            setStreamText(prev => prev + token);
            setTokenCount(prev => prev + 1);
          },
          undefined,
          accumulated => {
            // Llega acumulado, no en deltas: se sustituye, no se concatena.
            reasoning = accumulated;
            setStreamReasoning(accumulated);
          },
        )
        .then(fullText => {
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
              ? [{id: nextId('t'), kind: 'text' as const, text: fullText}]
              : []),
          ]);
        })
        .catch(err => {
          setIsStreaming(false);
          setStreamText('');
          setStreamReasoning('');
          setTokenCount(0);
          setBlocks(prev => [
            ...prev,
            {
              id: nextId('sys'),
              kind: 'system',
              text: err?.message || 'error durante la generación',
              level: 'error',
            },
          ]);
        });
    },
    [llm],
  );

  const handleSend = useCallback(() => send(input), [input, send]);
  const handleStop = useCallback(() => llm.stopGeneration(), [llm]);

  /* ─── Derived ─── */

  const showEmptyState =
    blocks.length === 0 && !isStreaming && llm.status !== 'loading';
  const canSend = llm.status === 'ready' && input.trim().length > 0;

  // Por debajo de 10 tok/s el entero miente: 2,4 no es 2. Un decimal ahí,
  // entero por encima, que es como se lee el dato final.
  const rate = elapsed > 0 ? tokenCount / elapsed : 0;
  const liveRate = rate >= 10 ? String(Math.round(rate)) : rate.toFixed(1);
  const stats = llm.lastStats;

  const headerMeta = [
    llm.modelName ?? 'sin modelo',
    'en este equipo',
    `${blocks.length} msj`,
  ].join(' · ');

  /* ─── Render ─── */

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <StatusBar barStyle="light-content" backgroundColor={color.bg.base} />

      <KeyboardAvoidingView
        style={s.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* ── Cabecera ── */}
        <View style={s.header}>
          <View style={s.headerRow}>
            <Text style={s.title}>conversación</Text>
            <View style={s.headerActions}>
              <Pressable
                testID="new-conversation"
                onPress={startNew}
                hitSlop={r * 3}
                style={s.headerAction}>
                <Text style={s.action}>nueva</Text>
              </Pressable>
              <Pressable
                testID="open-settings"
                onPress={onOpenSettings}
                hitSlop={r * 3}
                style={s.headerAction}>
                <Text style={s.action}>ajustes</Text>
              </Pressable>
            </View>
          </View>
          <Text style={s.headerMeta} numberOfLines={1}>
            {headerMeta}
          </Text>
        </View>

        {/* ── Cuerpo ── */}
        {showEmptyState ? (
          <View style={s.empty}>
            <Text style={s.display}>sin mensajes</Text>
            <Text style={s.emptyLead}>
              {llm.modelName
                ? 'El modelo ya está en memoria. Nada de lo que escribas aquí toca la red.'
                : 'Carga un modelo .gguf para empezar. Nada de lo que escribas aquí toca la red.'}
            </Text>
            <Text style={s.emptyLabel}>EMPEZAR POR</Text>
            <View style={s.starters}>
              {STARTERS.map(starter => (
                <Pressable
                  key={starter}
                  onPress={() => setInput(starter)}
                  style={({pressed}) => [
                    s.starter,
                    pressed && s.pressed,
                  ]}>
                  <Text style={s.caretMark}>›</Text>
                  <Text style={s.starterText}>{starter}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={s.fill}
            contentContainerStyle={s.stream}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {blocks.map(b => (
              <RenderBlock key={b.id} block={b} />
            ))}
            {isStreaming && streamReasoning !== '' && (
              <ReasoningBlock text={streamReasoning} live />
            )}
            {isStreaming && <ModelBlock text={streamText} cursor />}
          </ScrollView>
        )}

        {/* ── Estado de generación ── */}
        {llm.status === 'loading' && (
          <View style={s.statusRow}>
            <Text style={s.statusLive}>cargando</Text>
            <Text style={s.statusItem}>{llm.loadProgress}%</Text>
            <Text style={s.statusItem} numberOfLines={1}>
              {llm.modelName}
            </Text>
          </View>
        )}
        {isStreaming && (
          <View style={s.statusRow}>
            <Text style={s.statusLive}>generando</Text>
            <Text style={s.statusItem}>{liveRate} tok/s</Text>
            <Text style={s.statusItem}>{elapsed.toFixed(1)} s</Text>
            <Pressable onPress={handleStop} hitSlop={r * 3} style={s.stop}>
              <Text style={s.action}>detener</Text>
            </Pressable>
          </View>
        )}
        {!isStreaming && stats && (
          <View style={s.statusRow}>
            <Text style={s.statusItem}>
              {Math.round(stats.tokensPerSecond)} tok/s
            </Text>
            <Text style={s.statusItem}>
              {(stats.promptMs / 1000).toFixed(1)} s
            </Text>
            <Text style={s.statusItem}>{stats.tokensPredicted} tok</Text>
            {stats.partial && <Text style={s.statusItem}>parcial</Text>}
            {/* Sin tope de tokens, agotar la ventana es el límite real. */}
            {stats.stopReason === 'contextFull' && (
              <Text style={s.statusItem}>ventana agotada</Text>
            )}
          </View>
        )}

        {/* ── Pie ── */}
        <View style={s.footer}>
          <Pressable
            onPress={onOpenModels}
            style={({pressed}) => [s.footerRow, pressed && s.pressedRow]}>
            <Text style={s.footerText} numberOfLines={1}>
              modelo · <Text style={s.footerStrong}>
                {llm.modelName ?? 'ninguno'}
              </Text> ▸
            </Text>
            {llm.contextUsage && (
              <Text style={s.footerText}>
                {formatTokens(llm.contextUsage.used)} /{' '}
                {formatTokens(llm.contextUsage.total)}
              </Text>
            )}
          </Pressable>
          <View
            style={[
              s.inputRow,
              {paddingBottom: insets.bottom + metric.footer.inputBottom},
            ]}>
            <Text style={s.caretMark}>›</Text>
            <TextInput
              value={input}
              onChangeText={setInput}
              onSubmitEditing={handleSend}
              placeholder={getPlaceholder(llm.status)}
              placeholderTextColor={color.fg.mute}
              style={s.input}
              returnKeyType="send"
              blurOnSubmit={false}
              editable={!llm.isInputBlocked}
            />
            <Pressable
              onPress={handleSend}
              disabled={!canSend}
              hitSlop={r * 2}
              style={s.sendHit}>
              <Text style={canSend ? s.send : s.sendOff}>ENVIAR</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Estilos ─── */

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: color.bg.base},
  fill: {flex: 1},

  /* Cabecera */
  header: {
    paddingHorizontal: space.gutter,
    paddingTop: metric.header.top,
    paddingBottom: metric.header.bottom,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.hair,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    minHeight: space.touch,
  },
  headerAction: {
    justifyContent: 'center',
    minHeight: space.touch,
  },
  title: {...type.lead, color: color.fg.hi},
  action: {...type.meta, color: color.fg.dim},
  headerMeta: {
    ...type.meta,
    color: color.fg.mute,
    marginTop: metric.header.metaTop,
  },

  /* Turnos */
  stream: {paddingTop: metric.turn.top, paddingBottom: space.blockLoose},
  turn: {marginBottom: metric.turn.topLoose},
  label: {
    ...type.nano,
    color: color.fg.mute,
    paddingHorizontal: space.gutter,
    marginBottom: metric.turn.labelGap,
  },
  gutter: {paddingHorizontal: space.gutter},
  quote: {
    marginHorizontal: space.gutter,
    borderLeftWidth: hairline,
    borderLeftColor: color.rule.strong,
    paddingLeft: space.quote,
  },
  body: {...type.body, color: color.fg.base},
  meta: {...type.meta, color: color.fg.mute},
  caret: {color: color.accent},

  /* Razonamiento: borrador plegado, sin acento y en el tono más apagado. */
  reasoningHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingRight: space.gutter,
    minHeight: space.touch,
  },
  headerActions: {flexDirection: 'row', gap: metric.status.gap},
  reasoningHint: {...type.meta, color: color.fg.ghost},
  reasoningText: {...type.ui, color: color.fg.mute},

  /* Estado vacío */
  empty: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.gutter,
    paddingBottom: metric.empty.bottom,
  },
  display: {...type.display, color: color.fg.hi},
  emptyLead: {
    ...type.ui,
    color: color.fg.mute,
    marginTop: metric.empty.leadTop,
    maxWidth: metric.empty.leadWidth,
  },
  emptyLabel: {
    ...type.nano,
    color: color.fg.mute,
    marginTop: metric.empty.labelTop,
  },
  starters: {
    marginTop: metric.empty.listTop,
    borderTopWidth: hairline,
    borderTopColor: color.rule.hair,
  },
  starter: {
    flexDirection: 'row',
    gap: metric.empty.rowGap,
    alignItems: 'center',
    paddingVertical: metric.empty.rowY,
    minHeight: space.touch,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.hair,
  },
  pressed: {backgroundColor: color.bg.press},
  pressedRow: {backgroundColor: color.bg.press},
  starterText: {...type.body, color: color.fg.base, flex: 1},
  caretMark: {...type.body, color: color.accent},

  /* Estado de generación */
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metric.status.gap,
    paddingHorizontal: space.gutter,
    paddingTop: metric.status.top,
    paddingBottom: space.rhythm * 2,
  },
  statusLive: {...type.meta, color: color.accent},
  statusItem: {...type.meta, color: color.fg.mute},
  stop: {marginLeft: 'auto', justifyContent: 'center', minHeight: space.touch},

  /* Pie */
  footer: {borderTopWidth: hairline, borderTopColor: color.rule.strong},
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: space.gutter,
    paddingVertical: metric.footer.rowY,
    borderBottomWidth: hairline,
    borderBottomColor: color.rule.hair,
  },
  footerText: {...type.meta, color: color.fg.mute},
  footerStrong: {color: color.fg.base},
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metric.footer.inputGap,
    paddingHorizontal: space.gutter,
    paddingTop: metric.footer.inputTop,
    minHeight: space.touch,
  },
  input: {
    ...type.body,
    color: color.fg.base,
    flex: 1,
    padding: 0,
    margin: 0,
  },
  sendHit: {justifyContent: 'center', minHeight: space.touch},
  send: {...type.nano, color: color.fg.dim},
  sendOff: {...type.nano, color: color.fg.ghost},
});
