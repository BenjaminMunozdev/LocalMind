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
import type {ModelStatus, UseLlamaModel} from '../hooks/useLlamaModel';
import type {StoredBlock} from '../lib/storage';
import {displayModelId} from '../lib/providers';
import {splitSegments} from '../lib/segments';
import CodeBlock from '../components/CodeBlock';
import CopyAction from '../components/CopyAction';
import {color, hairline, metric, space, type} from '../theme';

const r = space.unit;

/** Margen para que el desplazamiento cierre antes de medir el fondo. */
const SETTLE_MS = 60;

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
function ModelBlock({
  text,
  cursor,
  partial,
}: {
  text: string;
  cursor?: boolean;
  partial?: boolean;
}) {
  const segments = splitSegments(text);

  return (
    <View style={s.turn}>
      {/* Mientras genera no hay nada cerrado que copiar. */}
      {cursor ? (
        <Label>MODELO</Label>
      ) : (
        <View style={s.blockHead}>
          <Label>{partial ? 'MODELO · INCOMPLETO' : 'MODELO'}</Label>
          <CopyAction text={text} testID="copy-answer" />
        </View>
      )}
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
        <Text style={[s.meta, s.gutter]} testID="partial-note">
          la app se cerró aquí · el modelo no lo recuerda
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
    ? 'RAZONANDO'
    : partial
    ? 'RAZONAMIENTO · INCOMPLETO'
    : 'RAZONAMIENTO';
  const lines = text.trim().split('\n').length;

  return (
    <View style={s.turn}>
      <Pressable
        testID="reasoning-toggle"
        onPress={() => setOpen(v => !v)}
        hitSlop={r * 3}
        style={s.reasoningHead}>
        <Label>{label}</Label>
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
      return <ModelBlock text={block.text} partial={block.partial} />;
    case 'reasoning':
      return <ReasoningBlock text={block.text} partial={block.partial} />;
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
      const bottom = slack <= metric.stream.bottomSlack;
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
  // «En este equipo» es una afirmación de privacidad: con un remoto es falsa,
  // y lo que hay que decir es adónde va lo que se escribe.
  const remoteProvider = remote
    ? llm.activeProvider?.name ?? 'un proveedor'
    : null;

  const headerMeta = [
    llm.modelName ?? 'sin modelo',
    remoteProvider ? `vía ${remoteProvider}` : 'en este equipo',
    `${blocks.length} msj`,
  ].join(' · ');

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
          <View style={s.headerRow}>
            <Text style={s.title}>conversación</Text>
            <View style={s.headerActions}>
              <Pressable
                testID="open-history"
                onPress={onOpenHistory}
                hitSlop={r * 3}
                style={s.headerAction}>
                <Text style={s.action}>historial</Text>
              </Pressable>
              <Pressable
                testID="new-conversation"
                onPress={startNew}
                hitSlop={r * 3}
                style={s.headerAction}>
                <Text style={s.action}>nueva</Text>
              </Pressable>
            </View>
          </View>
          <Text style={s.headerMeta} numberOfLines={1}>
            {headerMeta}
          </Text>
        </View>

        {/* ── Cuerpo ── */}
        {showEmptyState ? (
          // Con el teclado abierto no cabe entero: desplaza en vez de
          // derramarse por encima de la cabecera.
          <ScrollView
            style={s.fill}
            contentContainerStyle={s.empty}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <Text style={s.display}>sin mensajes</Text>
            <Text style={s.emptyLead}>
              {remoteProvider
                ? `Lo que escribas se envía a ${remoteProvider}, junto con toda la conversación.`
                : llm.modelName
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
              <RenderBlock key={b.id} block={b} />
            ))}
            {isStreaming && streamReasoning !== '' && (
              <ReasoningBlock text={streamReasoning} live />
            )}
            {isStreaming && <ModelBlock text={streamText} cursor />}
          </ScrollView>
        )}

        {/* ── Contenido nuevo mientras se lee más arriba ── */}
        {!pinned && pending && (
          <Pressable
            testID="jump-to-end"
            onPress={jumpToEnd}
            style={({pressed}) => [s.pendingRow, pressed && s.pressedRow]}>
            <Text style={s.pendingText}>hay contenido nuevo abajo</Text>
            <Text style={s.action}>bajar</Text>
          </Pressable>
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
            {!remote && <Text style={s.statusItem}>{liveRate} tok/s</Text>}
            <Text style={s.statusItem}>{elapsed.toFixed(1)} s</Text>
            <Pressable onPress={handleStop} hitSlop={r * 3} style={s.stop}>
              <Text style={s.action}>detener</Text>
            </Pressable>
          </View>
        )}
        {!isStreaming && stats && (
          <View style={s.statusRow}>
            {/* Sin cuenta de tokens del proveedor, se calla en vez de inventar. */}
            {stats.tokensKnown && (
              <Text style={s.statusItem}>
                {Math.round(stats.tokensPerSecond)} tok/s
              </Text>
            )}
            <Text style={s.statusItem}>
              {(stats.promptMs / 1000).toFixed(1)} s
            </Text>
            {stats.tokensKnown && (
              <Text style={s.statusItem}>{stats.tokensPredicted} tok</Text>
            )}
            {stats.partial && <Text style={s.statusItem}>parcial</Text>}
            {/* Sin tope de tokens, agotar la ventana es el límite real. */}
            {stats.stopReason === 'contextFull' && (
              <Text style={s.statusItem}>ventana agotada</Text>
            )}
            {/* En remoto es el max_tokens que se manda en cada petición. */}
            {stats.stopReason === 'limit' && (
              <Text style={s.statusItem}>
                {stats.origin === 'remote' ? 'límite del proveedor' : 'tope de salida'}
              </Text>
            )}
            {stats.stopReason === 'filtered' && (
              <Text style={s.statusItem}>cortada por el proveedor</Text>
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
              </Text>
              {remoteProvider ? ` · ${remoteProvider}` : ''} ▸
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
              {
                paddingBottom:
                  (keyboardUp ? 0 : insets.bottom) + metric.footer.inputBottom,
              },
            ]}>
            <Text style={s.caretMark}>›</Text>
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
              placeholderTextColor={color.text.tertiary}
              style={s.input}
              multiline
              submitBehavior="submit"
              returnKeyType="send"
              editable={!llm.isInputBlocked}
            />
            <Pressable
              testID="send"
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
  root: {flex: 1, backgroundColor: color.bg.app},
  fill: {flex: 1},

  /* Cabecera */
  header: {
    paddingHorizontal: space.screen,
    paddingTop: metric.header.top,
    paddingBottom: metric.header.bottom,
    borderBottomWidth: hairline,
    borderBottomColor: color.border.divider,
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
  title: {...type.headerTitle, color: color.text.primary},
  action: {...type.label, color: color.text.secondary},
  headerMeta: {
    ...type.label,
    color: color.text.tertiary,
    marginTop: metric.header.metaTop,
  },

  /* Turnos */
  stream: {paddingTop: metric.turn.top, paddingBottom: metric.listBottom},
  turn: {marginBottom: metric.turn.topLoose},
  label: {
    ...type.label,
    color: color.text.tertiary,
    paddingHorizontal: space.screen,
    marginBottom: metric.turn.labelGap,
  },
  gutter: {paddingHorizontal: space.screen},
  quote: {
    marginHorizontal: space.screen,
    borderLeftWidth: hairline,
    borderLeftColor: color.border.subtle,
    paddingLeft: metric.quote,
  },
  body: {...type.body, color: color.text.primary},
  meta: {...type.label, color: color.text.tertiary},
  caret: {color: color.text.primary},

  /* Razonamiento: borrador plegado, sin acento y en el tono más apagado. */
  reasoningHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingRight: space.screen,
    minHeight: space.touch,
  },
  headerActions: {flexDirection: 'row', gap: metric.status.gap},
  blockHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingRight: space.screen,
  },
  reasoningHint: {...type.label, color: color.text.disabled},
  reasoningText: {...type.secondary, color: color.text.tertiary},

  /* Estado vacío */
  empty: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.screen,
    paddingBottom: metric.empty.bottom,
  },
  display: {...type.greeting, color: color.text.primary},
  emptyLead: {
    ...type.secondary,
    color: color.text.tertiary,
    marginTop: metric.empty.leadTop,
    maxWidth: metric.empty.leadWidth,
  },
  emptyLabel: {
    ...type.label,
    color: color.text.tertiary,
    marginTop: metric.empty.labelTop,
  },
  starters: {
    marginTop: metric.empty.listTop,
    borderTopWidth: hairline,
    borderTopColor: color.border.divider,
  },
  starter: {
    flexDirection: 'row',
    gap: metric.empty.rowGap,
    alignItems: 'center',
    paddingVertical: metric.empty.rowY,
    minHeight: space.touch,
    borderBottomWidth: hairline,
    borderBottomColor: color.border.divider,
  },
  pressed: {backgroundColor: color.bg.input},
  pressedRow: {backgroundColor: color.bg.input},
  starterText: {...type.body, color: color.text.primary, flex: 1},
  caretMark: {...type.body, color: color.text.primary},

  /* Aviso de contenido nuevo: misma fila que la de modelo del pie. */
  pendingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space.screen,
    paddingVertical: metric.footer.rowY,
    minHeight: space.touch,
    borderTopWidth: hairline,
    borderTopColor: color.border.divider,
  },
  pendingText: {...type.label, color: color.text.tertiary},

  /* Estado de generación */
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metric.status.gap,
    paddingHorizontal: space.screen,
    paddingTop: metric.status.top,
    paddingBottom: space.unit * 2,
  },
  statusLive: {...type.label, color: color.text.primary},
  statusItem: {...type.label, color: color.text.tertiary},
  stop: {marginLeft: 'auto', justifyContent: 'center', minHeight: space.touch},

  /* Pie */
  footer: {borderTopWidth: hairline, borderTopColor: color.border.subtle},
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: space.screen,
    paddingVertical: metric.footer.rowY,
    borderBottomWidth: hairline,
    borderBottomColor: color.border.divider,
  },
  footerText: {...type.label, color: color.text.tertiary},
  footerStrong: {color: color.text.primary},
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metric.footer.inputGap,
    paddingHorizontal: space.screen,
    paddingTop: metric.footer.inputTop,
    minHeight: space.touch,
  },
  input: {
    ...type.body,
    color: color.text.primary,
    flex: 1,
    maxHeight: metric.footer.inputMaxHeight,
    padding: 0,
    margin: 0,
  },
  sendHit: {justifyContent: 'center', minHeight: space.touch},
  send: {...type.label, color: color.text.secondary},
  sendOff: {...type.label, color: color.text.disabled},
});
