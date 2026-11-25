import React, {useState, useRef, useEffect, useCallback} from 'react';
import {
  AppState,
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  StatusBar,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
} from 'react-native';
import type {NativeScrollEvent, NativeSyntheticEvent} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {
  GenerationStats,
  ModelStatus,
  UseLlamaModel,
} from '../hooks/useLlamaModel';
import type {StoredBlock} from '../lib/storage';
import {displayModelId} from '../lib/providers';
import {splitSegments} from '../lib/segments';
import CodeBlock from '../components/CodeBlock';
import CopyAction from '../components/CopyAction';
import Icon from '../components/Icon';
import {
  color,
  hairline,
  icon,
  layout,
  radius,
  space,
  type,
} from '../theme';

/** Margen para que el desplazamiento cierre antes de medir el fondo. */
const SETTLE_MS = 60;

/** El contador de contexto solo aparece a partir de esta ocupación. */
const CONTEXT_WARN = 0.7;

/** De un botón redondo de 36 a los 44 de zona táctil mínima. */
const BUTTON_SLOP = (space.touch - layout.composer.button) / 2;

/**
 * Lo que sobra de la zona de copiar alrededor del icono: se descuenta de la
 * sangría para que el icono, y no su zona, quede alineado con el texto.
 */
const COPY_INSET = (layout.action.hit - icon.action) / 2;

/* ─── Block types ─── */

type Block =
  | {id: string; kind: 'user'; text: string}
  // `partial`: el proceso murió mientras el modelo escribía esto.
  | {id: string; kind: 'text'; text: string; partial?: boolean}
  | {id: string; kind: 'reasoning'; text: string; partial?: boolean}
  | {id: string; kind: 'system'; text: string; level: 'info' | 'error' | 'success'};

/** Arranques sugeridos del estado vacío. */
const STARTERS = [
  'Explícame este trozo de código',
  'Resume un archivo del dispositivo',
  'Reescribe esto en un tono seco',
];

/* ─── Piezas ─── */

/** Mensaje del usuario: burbuja a la derecha. */
function UserBlock({text}: {text: string}) {
  return (
    <View style={[s.turn, s.userRow]}>
      <View style={s.bubble}>
        <Text style={s.bubbleText}>{text}</Text>
      </View>
    </View>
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
}: {
  text: string;
  cursor?: boolean;
  partial?: boolean;
  /** Línea de métricas, solo si hay datos reales para este turno. */
  metrics?: string | null;
}) {
  const segments = splitSegments(text);

  return (
    <View style={s.turn}>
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
      {/*
        Un turno a medias no es una respuesta y tampoco vuelve al contexto:
        el modelo no recuerda haberlo escrito. Queda dicho aquí en vez de
        dejar que el usuario lo suponga.
      */}
      {partial ? (
        <Text style={[s.note, s.gutter]} testID="partial-note">
          incompleto · la app se cerró aquí · el modelo no lo recuerda
        </Text>
      ) : null}
      {/* Mientras genera no hay nada cerrado que copiar. */}
      {!cursor || metrics ? (
        <View style={s.actions}>
          {!cursor ? <CopyAction text={text} testID="copy-answer" /> : null}
          {metrics ? <Text style={s.metrics}>{metrics}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Cursor de generación. */
function Caret() {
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
  const [open, setOpen] = useState(false);
  const label = live
    ? 'Razonando'
    : partial
    ? 'Razonamiento · incompleto'
    : 'Razonamiento';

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
          tint={color.text.secondary}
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
function SystemBlock({text, level}: {text: string; level: string}) {
  return (
    <View style={[s.turn, s.gutter]}>
      <Text style={level === 'error' ? s.systemError : s.system}>{text}</Text>
    </View>
  );
}

function RenderBlock({
  block,
  metrics,
}: {
  block: Block;
  metrics?: string | null;
}) {
  switch (block.kind) {
    case 'user':
      return <UserBlock text={block.text} />;
    case 'text':
      return (
        <ModelBlock
          text={block.text}
          partial={block.partial}
          metrics={metrics}
        />
      );
    case 'reasoning':
      return <ReasoningBlock text={block.text} partial={block.partial} />;
    case 'system':
      return <SystemBlock text={block.text} level={block.level} />;
    default:
      return null;
  }
}

/** "3.2k / 8.0k" — miles con una decimal. */
function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Métricas del último turno, solo con lo que el motor sabe de verdad. */
function statsLine(stats: GenerationStats): string {
  const parts: string[] = [];
  // Sin cuenta de tokens del proveedor, se calla en vez de inventar.
  if (stats.tokensKnown) {
    parts.push(`${Math.round(stats.tokensPerSecond)} tok/s`);
  }
  parts.push(`${(stats.promptMs / 1000).toFixed(1)} s`);
  if (stats.tokensKnown) {
    parts.push(`${stats.tokensPredicted} tok`);
  }
  if (stats.partial) {
    parts.push('parcial');
  }
  // Sin tope de tokens, agotar la ventana es el límite real.
  if (stats.stopReason === 'contextFull') {
    parts.push('ventana agotada');
  }
  // En remoto es el max_tokens que se manda en cada petición.
  if (stats.stopReason === 'limit') {
    parts.push(
      stats.origin === 'remote' ? 'límite del proveedor' : 'tope de salida',
    );
  }
  if (stats.stopReason === 'filtered') {
    parts.push('cortada por el proveedor');
  }
  return parts.join(' · ');
}

function getPlaceholder(status: ModelStatus): string {
  switch (status) {
    case 'idle':
    case 'error':
      return 'Carga un modelo para empezar';
    case 'picking':
      return 'Seleccionando modelo';
    case 'loading':
      return 'Cargando modelo en memoria';
    case 'generating':
      return 'Generando respuesta';
    case 'ready':
      return 'Pregunta o pide una tarea';
  }
}

/* ─── Pantalla ─── */

export default function Conversation({
  llm,
  onOpenModels,
  onOpenHistory,
}: {
  llm: UseLlamaModel;
  onOpenModels: () => void;
  onOpenHistory: () => void;
}) {
  const insets = useSafeAreaInsets();

  // El transcript de la conversación abierta AHORA, no el del arranque. La
  // pantalla se desmonta al ir a otra, y al volver puede haber otra abierta:
  // la del historial, o una nueva que pidió el selector. Partir de la foto
  // del arranque la enseñaba y, peor, la guardaba dentro de la abierta.
  const [blocks, setBlocks] = useState<Block[]>(
    () => llm.currentBlocks() as Block[],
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
  const idRef = useRef(blocks.length);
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
  const atBottomRef = useRef(true);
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
      atBottomRef.current = bottom;
      setPinned(bottom);
      if (bottom) {
        setPending(false);
      }
    },
    [],
  );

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
    if (isStreaming) {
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
        ...(llm.reducedLoad
          ? [
              {
                id: nextId('sys'),
                kind: 'system' as const,
                text:
                  'modo reducido: la carga anterior de este modelo cerró la app, ' +
                  'así que ahora usa menos contexto y no usa la GPU',
                level: 'info' as const,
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
  }, [llm.status, llm.error, llm.modelName, llm.gpuEnabled, llm.reducedLoad]);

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
        text: `modelo remoto · ${providerName ?? 'proveedor'} · ${displayModelId(active.model)} · la conversación sale del dispositivo`,
        level: 'info',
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
        text: `historial recortado · ${dropped} ${
          dropped === 1 ? 'mensaje antiguo salió' : 'mensajes antiguos salieron'
        } del contexto`,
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
        text: 'generación detenida · el modelo se liberó al salir de la app',
        level: 'info',
      },
    ]);
  }, [llm.stoppedInBackground]);

  /* ─── Nueva conversación ─── */

  // Sin confirmación: ya no borra nada. La conversación abierta queda
  // guardada en el historial y esto solo abre una en blanco.
  const startNew = useCallback(() => {
    if (blocks.length === 0 && !llm.hasConversation()) {
      return;
    }
    llm.newConversation();
  }, [blocks.length, llm]);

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
    setBlocks(restored);
    idRef.current = restored.length;
    setStreamText('');
    setStreamReasoning('');
    liveRef.current = {text: '', reasoning: ''};
    seenDropRef.current = 0;
    atBottomRef.current = true;
    setPinned(true);
    setPending(false);
  }, [version, currentBlocks]);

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
      const asked: Block[] = [
        ...blocks,
        {id: nextId('u'), kind: 'user', text},
      ];
      setBlocks(asked);
      setStreamText('');
      setStreamReasoning('');
      setTokenCount(0);
      setElapsed(0);
      startedAtRef.current = 0;
      liveRef.current = {text: '', reasoning: ''};
      streamingRef.current = true;
      setIsStreaming(true);

      let reasoning = '';
      const turn = llm.sendMessage(
        text,
        token => {
          if (startedAtRef.current === 0) {
            startedAtRef.current = Date.now();
          }
          liveRef.current.text += token;
          setStreamText(prev => prev + token);
          setTokenCount(prev => prev + 1);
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
    [blocks, llm, persistPartial],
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
  // En remoto cada aviso del stream no es un token (Gemini manda trozos
  // grandes): contarlos daría una velocidad inventada. Solo el cronómetro.
  const remote = llm.activeModel?.kind === 'remote';
  const liveMetrics = [
    ...(remote ? [] : [`${liveRate} tok/s`]),
    `${elapsed.toFixed(1)} s`,
  ].join(' · ');
  // «En este equipo» es una afirmación de privacidad: con un remoto es falsa,
  // y lo que hay que decir es adónde va lo que se escribe.
  const remoteProvider = remote
    ? llm.activeProvider?.name ?? 'un proveedor'
    : null;

  // Las métricas son las del último turno, así que van bajo la última
  // respuesta y bajo ninguna otra: el hook no las guarda por mensaje.
  let lastAnswerId: string | null = null;
  if (!isStreaming && stats) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (blocks[i].kind === 'text') {
        lastAnswerId = blocks[i].id;
        break;
      }
    }
  }
  const lastMetrics = stats ? statsLine(stats) : null;

  const usage = llm.contextUsage;
  const showContext =
    usage !== null && usage.total > 0 && usage.used / usage.total > CONTEXT_WARN;

  /* ─── Render ─── */

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <StatusBar barStyle="light-content" backgroundColor={color.bg.app} />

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
            accessibilityLabel="Abrir menú"
            style={s.headerButton}>
            <Icon name="menu" size={icon.header} tint={color.text.primary} />
          </Pressable>
          <Pressable
            testID="open-models"
            onPress={onOpenModels}
            accessibilityRole="button"
            accessibilityLabel="Cambiar de modelo"
            style={s.headerCenter}>
            <Text style={s.title} numberOfLines={1} ellipsizeMode="middle">
              {llm.modelName ?? 'Elegir modelo'}
            </Text>
            <Icon
              name="chevronDown"
              size={icon.chevron}
              tint={color.text.secondary}
            />
          </Pressable>
          <Pressable
            testID="new-conversation"
            onPress={startNew}
            accessibilityRole="button"
            accessibilityLabel="Nueva conversación"
            style={s.headerButton}>
            <Icon name="pencil" size={icon.header} tint={color.text.primary} />
          </Pressable>
        </View>

        {/* ── Cuerpo ── */}
        <View style={s.fill}>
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
                  tint={color.accent.on}
                />
              </View>
              <Text style={s.greeting}>¿En qué te ayudo?</Text>
              <Text style={s.emptyNote}>
                {remoteProvider
                  ? `Lo que escribas se envía a ${remoteProvider}, junto con toda la conversación.`
                  : llm.modelName
                  ? 'El modelo ya está en memoria. Nada de lo que escribas aquí toca la red.'
                  : 'Carga un modelo .gguf para empezar. Nada de lo que escribas aquí toca la red.'}
              </Text>
            </ScrollView>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={s.fill}
              contentContainerStyle={s.stream}
              keyboardShouldPersistTaps="handled"
              onScroll={onScroll}
              scrollEventThrottle={SETTLE_MS}
              showsVerticalScrollIndicator={false}>
              {blocks.map(b => (
                <RenderBlock
                  key={b.id}
                  block={b}
                  metrics={b.id === lastAnswerId ? lastMetrics : null}
                />
              ))}
              {isStreaming && streamReasoning !== '' && (
                <ReasoningBlock text={streamReasoning} live />
              )}
              {isStreaming && (
                <ModelBlock text={streamText} cursor metrics={liveMetrics} />
              )}
              {llm.status === 'loading' && (
                <View style={[s.turn, s.gutter]}>
                  <Text style={s.system} numberOfLines={1}>
                    Cargando {llm.modelName} · {llm.loadProgress}%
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
                  tint={color.text.secondary}
                />
                <Text style={s.jumpText}>Hay contenido nuevo abajo</Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* ── Sugerencias para empezar ── */}
        {showEmptyState && (
          <ScrollView
            horizontal
            style={s.suggestions}
            contentContainerStyle={s.suggestionsRow}
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}>
            {STARTERS.map(starter => (
              <Pressable
                key={starter}
                onPress={() => setInput(starter)}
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

        {/* ── Cuadro de texto ── */}
        <View
          style={[
            s.composerWrap,
            {
              paddingBottom:
                (keyboardUp ? 0 : insets.bottom) + layout.composer.marginBottom,
            },
          ]}>
          <View style={s.composer}>
            {/*
              Crece hacia arriba hasta cinco líneas y a partir de ahí
              desplaza. `submitBehavior='submit'` mantiene el retorno como
              envío pese al multiline —los mensajes cortos son el caso de cada
              día—, así que el salto de línea entra pegando texto.
            */}
            <TextInput
              value={input}
              onChangeText={setInput}
              onSubmitEditing={handleSend}
              placeholder={getPlaceholder(llm.status)}
              placeholderTextColor={color.text.secondary}
              selectionColor={color.text.secondary}
              style={s.input}
              multiline
              submitBehavior="submit"
              returnKeyType="send"
              editable={!llm.isInputBlocked}
            />
            <View style={s.controls}>
              {showContext && usage && (
                <Text style={s.context}>
                  {formatTokens(usage.used)} / {formatTokens(usage.total)}
                </Text>
              )}
              {isStreaming ? (
                <Pressable
                  testID="stop"
                  onPress={handleStop}
                  hitSlop={BUTTON_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel="Detener"
                  style={[s.round, s.roundOn]}>
                  <Icon
                    name="stop"
                    size={icon.stopSquare}
                    tint={color.button.primaryText}
                  />
                </Pressable>
              ) : (
                <Pressable
                  testID="send"
                  onPress={handleSend}
                  disabled={!canSend}
                  hitSlop={BUTTON_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel="Enviar"
                  accessibilityState={{disabled: !canSend}}
                  style={[s.round, canSend ? s.roundOn : s.roundOff]}>
                  <Icon
                    name="arrowUp"
                    size={icon.send}
                    tint={
                      canSend ? color.button.primaryText : color.text.disabled
                    }
                  />
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Estilos ─── */

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: color.bg.app},
  fill: {flex: 1},

  /* Cabecera */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: layout.header.padY,
    paddingHorizontal: layout.header.padX,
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
  title: {...type.headerTitle, color: color.text.primary, flexShrink: 1},

  /* Mensajes */
  stream: {paddingTop: space.message, paddingBottom: space.message},
  turn: {marginBottom: space.message},
  gutter: {paddingHorizontal: space.screen},
  userRow: {paddingHorizontal: space.screen, alignItems: 'flex-end'},
  bubble: {
    maxWidth: layout.bubble.maxWidth,
    backgroundColor: color.bg.userBubble,
    borderRadius: radius.userBubble,
    paddingVertical: layout.bubble.padY,
    paddingHorizontal: layout.bubble.padX,
  },
  bubbleText: {...type.input, color: color.text.primary},
  body: {...type.body, color: color.text.primary},
  note: {...type.label, color: color.text.tertiary},
  caret: {color: color.text.primary},
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.action.hit,
    paddingLeft: space.screen - COPY_INSET,
    paddingRight: space.screen,
  },
  metrics: {
    ...type.mono,
    color: color.text.tertiary,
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
  reasoningLabel: {...type.secondary, color: color.text.secondary},
  reasoningText: {
    ...type.secondary,
    color: color.text.secondary,
    marginTop: layout.reasoning.textTop,
  },

  /* Sistema */
  system: {...type.label, color: color.text.tertiary, textAlign: 'center'},
  systemError: {
    ...type.label,
    color: color.text.secondary,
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
    backgroundColor: color.accent.fill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  greeting: {
    ...type.greeting,
    color: color.text.primary,
    textAlign: 'center',
    marginTop: layout.empty.greetingGap,
  },
  emptyNote: {
    ...type.secondary,
    color: color.text.secondary,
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
    backgroundColor: color.bg.card,
    borderWidth: hairline,
    borderColor: color.border.subtle,
    borderRadius: radius.chip,
    paddingVertical: layout.suggestion.padY,
    paddingHorizontal: layout.suggestion.padX,
    justifyContent: 'center',
    minHeight: space.touch,
  },
  suggestionPressed: {backgroundColor: color.bg.input},
  suggestionTitle: {...type.suggestion, color: color.text.primary},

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
    borderRadius: radius.pill,
    backgroundColor: color.bg.input,
    borderWidth: hairline,
    borderColor: color.border.subtle,
  },
  jumpPressed: {backgroundColor: color.bg.userBubble},
  jumpText: {...type.label, color: color.text.secondary},

  /* Cuadro de texto */
  composerWrap: {paddingHorizontal: layout.composer.marginX},
  composer: {
    backgroundColor: color.bg.input,
    borderRadius: radius.composer,
    paddingTop: layout.composer.padTop,
    paddingLeft: layout.composer.padLeft,
    paddingRight: layout.composer.padRight,
    paddingBottom: layout.composer.padBottom,
    gap: layout.composer.rowGap,
  },
  input: {
    ...type.input,
    color: color.text.primary,
    maxHeight: layout.composer.inputMaxHeight,
    padding: 0,
    margin: 0,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: layout.composer.controlGap,
  },
  context: {...type.label, color: color.text.tertiary},
  round: {
    width: layout.composer.button,
    height: layout.composer.button,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundOn: {backgroundColor: color.button.primaryBg},
  roundOff: {backgroundColor: color.border.control},
});
