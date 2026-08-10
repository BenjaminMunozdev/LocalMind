import {useState, useRef, useEffect, useCallback} from 'react';
import {Platform} from 'react-native';
import {
  initLlama,
  releaseAllLlama,
  type LlamaContext,
  type TokenData,
  type RNLlamaOAICompatibleMessage,
} from 'llama.rn';
import {pickSingle, isCancel} from 'react-native-document-picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import DeviceInfo from 'react-native-device-info';
import {CommandInterceptor} from '../lib/CommandInterceptor';
import {ejecutarBusqueda} from '../lib/WebSearchService';

/* ─── Types ─── */

export type ModelStatus =
  | 'idle'
  | 'picking'
  | 'loading'
  | 'ready'
  | 'generating'
  | 'error';

export interface UseLlamaModel {
  status: ModelStatus;
  modelName: string | null;
  error: string | null;
  loadProgress: number;
  gpuEnabled: boolean;
  lowMemory: boolean;

  pickAndLoadModel: () => Promise<void>;
  sendMessage: (
    text: string,
    onToken: (token: string) => void,
    onSearchCommand?: (query: string) => void,
  ) => Promise<string>;
  stopGeneration: () => Promise<void>;
  releaseModel: () => Promise<void>;

  isInputBlocked: boolean;
}

/* ─── Constants ─── */

const SYSTEM_PROMPT =
  'Eres un asistente de IA. Si el usuario pregunta por eventos recientes, ' +
  'noticias, o información que desconoces, DEBES buscar en internet usando ' +
  'exactamente este formato: [BUSCAR:tu consulta]. El sistema pausará tu ' +
  'respuesta, realizará la búsqueda y te devolverá los resultados con el ' +
  'prefijo [RESULTADO WEB]. Usa esos resultados para continuar tu respuesta ' +
  'de forma natural.';

const RAM_THRESHOLD = 8 * 1024 * 1024 * 1024; // 8 GB in bytes

const STOP_WORDS = [
  '</s>', '<|end|>', '<|eot_id|>', '<|end_of_text|>',
  '<|im_end|>', '<|EOT|>', '<|END_OF_TURN_TOKEN|>',
  '<|end_of_turn|>', '<|endoftext|>',
];

const COMPLETION_PARAMS = {
  n_predict: 1024,
  stop: STOP_WORDS,
  temperature: 0.7,
  top_p: 0.9,
  top_k: 40,
  min_p: 0.05,
};

/** Memory-tier–dependent init params. */
function getInitParams(isLowMemory: boolean) {
  return {
    primary: {
      n_ctx: isLowMemory ? 2048 : 4096,
      n_batch: isLowMemory ? 512 : 1024,
      n_gpu_layers: 99,
      use_mlock: false,
      use_mmap: true,
    },
    fallback: {
      n_ctx: isLowMemory ? 1024 : 2048,
      n_batch: 256,
      n_gpu_layers: 0,
      use_mlock: false,
      use_mmap: true,
    },
  };
}

/** Max interaction pairs to retain in the sliding window. */
function getMaxInteractions(isLowMemory: boolean): number {
  return isLowMemory ? 2 : 8;
}

/* ─── Helpers ─── */

const {fs} = ReactNativeBlobUtil;
const cacheDir = fs.dirs.CacheDir;
const modelCacheDir = `${cacheDir}/llm_models`;

/**
 * On-boot cleanup: wipe stale model copies left by LMKD kills.
 * Runs once when the hook mounts.
 */
async function purgeModelCache(): Promise<void> {
  try {
    const exists = await fs.exists(modelCacheDir);
    if (!exists) {
      return;
    }
    const files = await fs.ls(modelCacheDir);
    for (const file of files) {
      try {
        await fs.unlink(`${modelCacheDir}/${file}`);
      } catch {
        // File already gone or locked — skip silently.
      }
    }
  } catch {
    // Directory doesn't exist or inaccessible — nothing to clean.
  }
}

/**
 * Resolve a content:// URI or fileCopyUri to an absolute filesystem path.
 *
 * Strategy:
 * 1. If fileCopyUri is a real path (starts with /), use it directly.
 * 2. Otherwise, copy the content:// URI into our managed cache dir
 *    via ReactNativeBlobUtil.fs.cp, which handles the ContentResolver.
 */
async function resolveModelPath(
  uri: string,
  fileCopyUri: string | null,
  fileName: string,
): Promise<string> {
  // 1. fileCopyUri from document-picker's copyTo: 'cachesDirectory'
  if (fileCopyUri) {
    const cleanPath = fileCopyUri.replace(/^file:\/\//, '');
    if (cleanPath.startsWith('/')) {
      return cleanPath;
    }
  }

  // 2. Fallback: manual copy via blob-util
  await fs.mkdir(modelCacheDir).catch(() => {});
  const dest = `${modelCacheDir}/${fileName}`;
  const destExists = await fs.exists(dest);
  if (destExists) {
    await fs.unlink(dest);
  }
  await fs.cp(uri, dest);
  return dest;
}

/**
 * Sliding window: keep system prompt + last N interactions.
 * Each interaction = 1 user message + 1 assistant message.
 * Drops oldest pairs first.
 */
function trimHistory(
  messages: RNLlamaOAICompatibleMessage[],
  maxInteractions: number,
): RNLlamaOAICompatibleMessage[] {
  const systemMsg = messages[0];
  const conversationMsgs = messages.slice(1);
  const maxMessages = maxInteractions * 2;

  if (conversationMsgs.length <= maxMessages) {
    return messages;
  }

  const trimmed = conversationMsgs.slice(-maxMessages);
  return [systemMsg, ...trimmed];
}

/* ─── Hook ─── */

export function useLlamaModel(): UseLlamaModel {
  const [status, setStatus] = useState<ModelStatus>('idle');
  const [modelName, setModelName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);
  const [gpuEnabled, setGpuEnabled] = useState(false);
  const [lowMemory, setLowMemory] = useState(true); // pessimistic default

  const contextRef = useRef<LlamaContext | null>(null);
  const cachedFileRef = useRef<string | null>(null);
  const messagesRef = useRef<RNLlamaOAICompatibleMessage[]>([
    {role: 'system', content: SYSTEM_PROMPT},
  ]);
  const generatingRef = useRef(false);
  const lowMemoryRef = useRef(true);

  // ── On-boot: detect RAM + purge orphaned model files ──
  useEffect(() => {
    (async () => {
      try {
        const totalRam = await DeviceInfo.getTotalMemory();
        const isLow = totalRam < RAM_THRESHOLD;
        lowMemoryRef.current = isLow;
        setLowMemory(isLow);
      } catch {
        // Detection failed — keep pessimistic default.
      }
    })();

    purgeModelCache();

    return () => {
      const ctx = contextRef.current;
      const cachedFile = cachedFileRef.current;
      if (ctx) {
        ctx.release().catch(() => {});
      }
      if (cachedFile) {
        fs.unlink(cachedFile).catch(() => {});
      }
    };
  }, []);

  // ── Release model + delete cached copy ──
  const releaseModel = useCallback(async () => {
    // Stop any ongoing generation
    if (contextRef.current && generatingRef.current) {
      try {
        await contextRef.current.stopCompletion();
      } catch {
        // Already stopped.
      }
    }

    // Release llama.rn context
    if (contextRef.current) {
      try {
        await contextRef.current.release();
      } catch {
        // Context already released.
      }
      contextRef.current = null;
    }

    // Delete the cached model file
    if (cachedFileRef.current) {
      try {
        await fs.unlink(cachedFileRef.current);
      } catch {
        // File already gone.
      }
      cachedFileRef.current = null;
    }

    // Reset all state
    messagesRef.current = [{role: 'system', content: SYSTEM_PROMPT}];
    generatingRef.current = false;
    setModelName(null);
    setGpuEnabled(false);
    setLoadProgress(0);
    setError(null);
    setStatus('idle');
  }, []);

  // ── Pick and load model ──
  const pickAndLoadModel = useCallback(async () => {
    if (status === 'picking' || status === 'loading') {
      return;
    }

    // If a model is already loaded, release it first
    if (contextRef.current) {
      await releaseModel();
    }

    setStatus('picking');
    setError(null);

    try {
      // 1. Pick .gguf file
      const result = await pickSingle({
        type: Platform.OS === 'android' ? ['*/*'] : ['public.data'],
        copyTo: 'cachesDirectory',
      });

      const fileName = result.name || 'model.gguf';
      if (!fileName.toLowerCase().endsWith('.gguf')) {
        setError('El archivo seleccionado no es un modelo .gguf');
        setStatus('error');
        return;
      }

      setStatus('loading');
      setLoadProgress(0);
      setModelName(fileName);

      // 2. Resolve content:// → absolute path
      const modelPath = await resolveModelPath(
        result.uri,
        result.fileCopyUri,
        fileName,
      );
      cachedFileRef.current = modelPath;

      // 3. Init llama.rn — params based on detected RAM tier
      const {primary, fallback} = getInitParams(lowMemoryRef.current);
      let context: LlamaContext;
      try {
        context = await initLlama(
          {model: modelPath, ...primary},
          progress => setLoadProgress(Math.round(progress)),
        );
      } catch (initError: any) {
        const msg = initError?.message?.toLowerCase() || '';
        const isOom =
          msg.includes('memory') ||
          msg.includes('alloc') ||
          msg.includes('mmap') ||
          msg.includes('oom');

        if (isOom) {
          try {
            context = await initLlama(
              {model: modelPath, ...fallback},
              progress => setLoadProgress(Math.round(progress)),
            );
          } catch (retryError: any) {
            throw new Error(
              `Sin RAM suficiente para este modelo, incluso en modo reducido. ` +
                `Prueba con un modelo más pequeño (Q2_K, Q3_K_S). ` +
                `Detalle: ${retryError?.message || retryError}`,
            );
          }
        } else {
          throw initError;
        }
      }

      contextRef.current = context;
      setGpuEnabled(context.gpu);
      setLoadProgress(100);
      setStatus('ready');
    } catch (err: any) {
      if (isCancel(err)) {
        setStatus(contextRef.current ? 'ready' : 'idle');
        setModelName(contextRef.current ? modelName : null);
        return;
      }
      setError(err?.message || 'Error desconocido al cargar el modelo');
      setStatus('error');
    }
  }, [status, modelName, releaseModel]);

  // ── Search interrupt state ──
  const searchInterruptRef = useRef({
    isInterrupted: false,
    query: null as string | null,
  });

  // ── Send message (streaming) ──
  const sendMessage = useCallback(
    async (
      text: string,
      onToken: (token: string) => void,
      onSearchCommand?: (query: string) => void,
    ): Promise<string> => {
      if (!contextRef.current) {
        throw new Error('No hay modelo cargado');
      }
      if (generatingRef.current) {
        throw new Error('Ya hay una generación en curso');
      }

      generatingRef.current = true;
      setStatus('generating');

      const useBuiltInSearch = !onSearchCommand;

      const interceptor = new CommandInterceptor(
        onToken,
        useBuiltInSearch
          ? query => {
              // 1. Flag the interrupt with the captured query
              searchInterruptRef.current = {isInterrupted: true, query};
              // 2. Abort the current generation immediately
              contextRef.current?.stopCompletion();
            }
          : onSearchCommand,
      );

      // Append user message
      messagesRef.current.push({role: 'user', content: text});
      messagesRef.current = trimHistory(
        messagesRef.current,
        getMaxInteractions(lowMemoryRef.current),
      );

      // Reset interrupt state before starting completion
      searchInterruptRef.current = {isInterrupted: false, query: null};

      try {
        // ── First completion ──
        const result = await contextRef.current!.completion(
          {
            messages: [...messagesRef.current],
            ...COMPLETION_PARAMS,
          },
          (data: TokenData) => {
            if (data.token) {
              interceptor.feed(data.token);
            }
          },
        );

        // Completion finished naturally (no interrupt)
        interceptor.flush();

        messagesRef.current.push({
          role: 'assistant',
          content: interceptor.getRawEmittedText(),
        });
        messagesRef.current = trimHistory(
          messagesRef.current,
          getMaxInteractions(lowMemoryRef.current),
        );

        return interceptor.getEmittedText();
      } catch (err: any) {
        interceptor.flush();

        // ── Search-initiated interrupt → RAG follow-up ──
        if (searchInterruptRef.current.isInterrupted) {
          const query = searchInterruptRef.current.query!;
          searchInterruptRef.current = {isInterrupted: false, query: null};

          // Save the partial response (with the raw [BUSCAR:] command) to history
          messagesRef.current.push({
            role: 'assistant',
            content: interceptor.getRawEmittedText(),
          });
          messagesRef.current = trimHistory(
            messagesRef.current,
            getMaxInteractions(lowMemoryRef.current),
          );

          let emittedText = interceptor.getEmittedText();

          // Execute the web search
          const searchResult = await ejecutarBusqueda(query);

          // Inject search results as context
          messagesRef.current.push({role: 'user', content: searchResult});
          messagesRef.current = trimHistory(
            messagesRef.current,
            getMaxInteractions(lowMemoryRef.current),
          );

          // Follow-up completion — no-op interceptor prevents infinite loops
          const followUp = new CommandInterceptor(onToken, () => {});

          const followResult = await contextRef.current!.completion(
            {
              messages: [...messagesRef.current],
              ...COMPLETION_PARAMS,
            },
            (data: TokenData) => {
              if (data.token) {
                followUp.feed(data.token);
              }
            },
          );

          followUp.flush();

          messagesRef.current.push({
            role: 'assistant',
            content: followResult.text,
          });
          messagesRef.current = trimHistory(
            messagesRef.current,
            getMaxInteractions(lowMemoryRef.current),
          );

          emittedText += followUp.getEmittedText();
          return emittedText;
        }

        // ── User cancellation or genuine error ──
        messagesRef.current.push({
          role: 'assistant',
          content: interceptor.getRawEmittedText(),
        });
        messagesRef.current = trimHistory(
          messagesRef.current,
          getMaxInteractions(lowMemoryRef.current),
        );

        if (err?.message?.includes('interrupted')) {
          return interceptor.getEmittedText();
        }
        throw err;
      } finally {
        generatingRef.current = false;
        if (contextRef.current) {
          setStatus('ready');
        }
      }
    },
    [],
  );

  // ── Stop generation ──
  const stopGeneration = useCallback(async () => {
    if (contextRef.current && generatingRef.current) {
      await contextRef.current.stopCompletion();
    }
  }, []);

  // ── Derived state ──
  const isInputBlocked =
    status === 'picking' || status === 'loading' || status === 'generating';

  return {
    status,
    modelName,
    error,
    loadProgress,
    gpuEnabled,
    lowMemory,
    pickAndLoadModel,
    sendMessage,
    stopGeneration,
    releaseModel,
    isInputBlocked,
  };
}
