import React, {useState, useRef, useEffect, useCallback} from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import {useLlamaModel, type ModelStatus} from '../hooks/useLlamaModel';
import type {StoredBlock} from '../lib/storage';

/* ─── Design tokens ─── */

const colors = {
  bg: '#0d0d0d',
  panel: '#161616',
  border: '#3a3a3e',
  borderSoft: '#2a2a2d',
  text: '#e7e5e2',
  dim: '#87878c',
  dim2: '#5f5f63',
  orange: '#d97757',
  green: '#7ec699',
  greenBg: '#10231a',
  red: '#e5707a',
  redBg: '#2a1216',
  yellow: '#e5c07a',
};

const mono = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

/* ─── Block types ─── */

type Block =
  | {id: string; kind: 'user'; text: string}
  | {id: string; kind: 'text'; text: string}
  | {id: string; kind: 'system'; text: string; level: 'info' | 'error' | 'success'};

/* ─── Spinner ─── */

const spinChars = ['✢', '✳', '✶', '✻'];

/* ─── Block renderers ─── */

function UserBlock({text}: {text: string}) {
  return (
    <View style={s.row}>
      <Text style={s.promptChar}>{'>'}</Text>
      <Text style={s.userText}>{text}</Text>
    </View>
  );
}

function TextBlock({text}: {text: string}) {
  return (
    <View style={s.row}>
      <Text style={s.orangeDot}>⏺</Text>
      <Text style={s.bodyText}>{text}</Text>
    </View>
  );
}

function SystemBlock({text, level}: {text: string; level: 'info' | 'error' | 'success'}) {
  const color =
    level === 'error' ? colors.red
    : level === 'success' ? colors.green
    : colors.yellow;

  const prefix =
    level === 'error' ? '✗'
    : level === 'success' ? '✓'
    : '⊹';

  return (
    <View style={s.row}>
      <Text style={[s.systemPrefix, {color}]}>{prefix}</Text>
      <Text style={[s.systemText, {color}]}>{text}</Text>
    </View>
  );
}

function StreamBlock({text}: {text: string}) {
  const [cursorOn, setCursorOn] = useState(true);

  useEffect(() => {
    const iv = setInterval(() => setCursorOn(v => !v), 530);
    return () => clearInterval(iv);
  }, []);

  return (
    <View style={s.row}>
      <Text style={s.orangeDot}>⏺</Text>
      <Text style={s.bodyText}>
        {text}
        <Text style={{color: colors.orange}}>{cursorOn ? '▌' : ' '}</Text>
      </Text>
    </View>
  );
}

function RenderBlock({block}: {block: Block}) {
  switch (block.kind) {
    case 'user':
      return <UserBlock text={block.text} />;
    case 'text':
      return <TextBlock text={block.text} />;
    case 'system':
      return <SystemBlock text={block.text} level={block.level} />;
    default:
      return null;
  }
}

/* ─── Placeholder text per status ─── */

function getPlaceholder(status: ModelStatus): string {
  switch (status) {
    case 'idle':
    case 'error':
      return 'Carga un modelo para comenzar…';
    case 'picking':
      return 'Seleccionando modelo…';
    case 'loading':
      return 'Cargando modelo en memoria…';
    case 'generating':
      return 'Generando respuesta…';
    case 'ready':
      return 'Escribe un mensaje…';
  }
}

/* ─── Main Chat Component ─── */

export default function Chat() {
  const llm = useLlamaModel();

  // Transcript restaurado por el hook con una lectura sincrona de MMKV.
  const [blocks, setBlocks] = useState<Block[]>(
    () => llm.initialBlocks as Block[],
  );
  const [input, setInput] = useState('');

  // Streaming state (kept separate for performance — only StreamBlock re-renders per token)
  const [streamText, setStreamText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [tokenCount, setTokenCount] = useState(0);

  // Spinner animation index
  const [spinIdx, setSpinIdx] = useState(0);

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

  /* ─── Spinner tick during loading or generating ─── */

  useEffect(() => {
    if (llm.status !== 'loading' && !isStreaming) {
      return;
    }
    const iv = setInterval(() => {
      setSpinIdx(i => (i + 1) % spinChars.length);
    }, 160);
    return () => clearInterval(iv);
  }, [llm.status, isStreaming]);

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
          text: `Modelo cargado: ${llm.modelName}${llm.gpuEnabled ? ' · GPU' : ' · CPU'}`,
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

  /* ─── Send message ─── */

  const handleSend = useCallback(() => {
    const text = input.trim();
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
    setTokenCount(0);
    setIsStreaming(true);

    llm
      .sendMessage(text, token => {
        setStreamText(prev => prev + token);
        setTokenCount(prev => prev + 1);
      })
      .then(fullText => {
        setIsStreaming(false);
        setStreamText('');
        setTokenCount(0);
        if (fullText) {
          setBlocks(prev => [
            ...prev,
            {id: nextId('t'), kind: 'text', text: fullText},
          ]);
        }
      })
      .catch(err => {
        setIsStreaming(false);
        setStreamText('');
        setTokenCount(0);
        setBlocks(prev => [
          ...prev,
          {
            id: nextId('sys'),
            kind: 'system',
            text: err?.message || 'Error durante la generación',
            level: 'error',
          },
        ]);
      });
  }, [input, llm]);

  /* ─── Stop generation ─── */

  const handleStop = useCallback(() => {
    llm.stopGeneration();
  }, [llm]);

  /* ─── Derived ─── */

  const showEmptyState =
    blocks.length === 0 && !isStreaming && llm.status !== 'loading';
  const showLoadingIndicator = llm.status === 'loading';
  const showGeneratingIndicator = isStreaming;

  /* ─── Render ─── */

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />

      <KeyboardAvoidingView
        style={s.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}>
        {/* ── Top bar ── */}
        <TouchableOpacity
          style={s.topBar}
          activeOpacity={0.6}
          onPress={() => llm.pickAndLoadModel()}>
          <View style={s.topBarRow}>
            <Text style={s.topBarTitle}>Local Mind</Text>
            {llm.modelName ? (
              <View style={s.topBarRight}>
                <Text style={s.topBarModel} numberOfLines={1}>
                  {llm.modelName}
                </Text>
                {llm.gpuEnabled && <Text style={s.gpuBadge}>GPU</Text>}
              </View>
            ) : (
              <Text style={s.topBarHint}>toca para cargar modelo</Text>
            )}
          </View>
          {llm.lowMemory && (
            <Text style={s.lowMemBadge}>⚠ Modo Memoria Restringida</Text>
          )}
        </TouchableOpacity>

        {/* ── Stream ── */}
        <ScrollView
          ref={scrollRef}
          style={s.stream}
          contentContainerStyle={s.streamContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {/* Empty state */}
          {showEmptyState && (
            <View style={s.emptyState}>
              <Text style={s.emptyIcon}>◇</Text>
              <Text style={s.emptyTitle}>Local Mind</Text>
              <Text style={s.emptySubtitle}>
                Selecciona un modelo .gguf desde la barra superior para comenzar.
              </Text>
              <Text style={s.emptyHint}>
                Escribe /model para abrir el selector.
              </Text>
            </View>
          )}

          {/* Blocks */}
          {blocks.map(b => (
            <RenderBlock key={b.id} block={b} />
          ))}

          {/* Live streaming block */}
          {isStreaming && <StreamBlock text={streamText} />}

          {/* Loading indicator */}
          {showLoadingIndicator && (
            <View style={s.indicatorRow}>
              <Text style={s.indicatorSpin}>{spinChars[spinIdx]}</Text>
              <Text style={s.indicatorText}>
                Cargando {llm.modelName}… {llm.loadProgress}%
              </Text>
            </View>
          )}

          {/* Generating indicator */}
          {showGeneratingIndicator && (
            <TouchableOpacity onPress={handleStop} activeOpacity={0.6}>
              <View style={s.indicatorRow}>
                <Text style={s.indicatorSpin}>{spinChars[spinIdx]}</Text>
                <Text style={s.indicatorText}>Generando…</Text>
                <Text style={s.indicatorMeta}>
                  {tokenCount} tokens · toca para detener
                </Text>
              </View>
            </TouchableOpacity>
          )}
        </ScrollView>

        {/* ── Input ── */}
        <View style={s.inputArea}>
          <View
            style={[
              s.inputRow,
              llm.isInputBlocked && s.inputRowDisabled,
            ]}>
            <Text style={s.inputPrompt}>{'>'}</Text>
            <TextInput
              value={input}
              onChangeText={setInput}
              onSubmitEditing={handleSend}
              placeholder={getPlaceholder(llm.status)}
              placeholderTextColor={colors.dim2}
              style={s.textInput}
              returnKeyType="send"
              blurOnSubmit={false}
              editable={!llm.isInputBlocked}
            />
          </View>
          <View style={s.inputFooter}>
            <Text style={s.inputFooterText}>
              {llm.modelName || 'sin modelo'}
            </Text>
            <Text style={s.inputFooterText}>
              {llm.status === 'ready'
                ? '/model para cambiar'
                : llm.status}
            </Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/* ─── Styles ─── */

const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },

  /* Top bar */
  topBar: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSoft,
  },
  topBarRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topBarTitle: {
    fontFamily: mono,
    fontSize: 11,
    color: colors.dim2,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    maxWidth: '60%',
  },
  topBarModel: {
    fontFamily: mono,
    fontSize: 10,
    color: colors.dim,
    flexShrink: 1,
  },
  topBarHint: {
    fontFamily: mono,
    fontSize: 10,
    color: colors.dim2,
    fontStyle: 'italic',
  },
  gpuBadge: {
    fontFamily: mono,
    fontSize: 8.5,
    color: colors.green,
    borderWidth: 1,
    borderColor: colors.green,
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    overflow: 'hidden',
  },

  /* Stream */
  stream: {
    flex: 1,
  },
  streamContent: {
    padding: 14,
    gap: 10,
    flexGrow: 1,
  },

  /* Empty state */
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 80,
    gap: 8,
  },
  emptyIcon: {
    fontFamily: mono,
    fontSize: 28,
    color: colors.orange,
    marginBottom: 8,
  },
  emptyTitle: {
    fontFamily: mono,
    fontSize: 14,
    color: colors.text,
  },
  emptySubtitle: {
    fontFamily: mono,
    fontSize: 11,
    color: colors.dim,
    textAlign: 'center',
    paddingHorizontal: 30,
    lineHeight: 18,
  },
  emptyHint: {
    fontFamily: mono,
    fontSize: 10,
    color: colors.dim2,
    marginTop: 4,
  },

  /* Shared row */
  row: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },

  /* User block */
  promptChar: {
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.dim,
    lineHeight: 20,
  },
  userText: {
    fontFamily: mono,
    fontSize: 12.5,
    color: '#ffffff',
    flex: 1,
    lineHeight: 20,
  },

  /* Text block */
  orangeDot: {
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.orange,
    lineHeight: 20,
  },
  bodyText: {
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.text,
    flex: 1,
    lineHeight: 20,
  },

  /* System block */
  systemPrefix: {
    fontFamily: mono,
    fontSize: 12.5,
    lineHeight: 20,
    width: 16,
    textAlign: 'center',
  },
  systemText: {
    fontFamily: mono,
    fontSize: 11.5,
    flex: 1,
    lineHeight: 20,
  },

  /* Indicators (loading / generating) */
  indicatorRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    paddingVertical: 2,
  },
  indicatorSpin: {
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.orange,
    width: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  indicatorText: {
    fontFamily: mono,
    fontSize: 11.5,
    color: colors.text,
    lineHeight: 18,
  },
  indicatorMeta: {
    fontFamily: mono,
    fontSize: 11.5,
    color: colors.dim2,
    lineHeight: 18,
  },

  /* Input area */
  inputArea: {
    paddingTop: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.panel,
  },
  inputRowDisabled: {
    opacity: 0.5,
  },
  inputPrompt: {
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.dim,
  },
  textInput: {
    flex: 1,
    fontFamily: mono,
    fontSize: 12.5,
    color: colors.text,
    padding: 0,
    margin: 0,
  },
  inputFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingHorizontal: 2,
  },
  inputFooterText: {
    fontFamily: mono,
    fontSize: 10.5,
    color: colors.dim2,
  },

  /* Low memory badge */
  lowMemBadge: {
    fontFamily: mono,
    fontSize: 9,
    color: colors.orange,
    marginTop: 4,
    letterSpacing: 0.3,
  },
});
