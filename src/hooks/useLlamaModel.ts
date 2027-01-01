/**
 * useLlamaModel
 *
 * El adaptador entre la app y la IA: le da a las pantallas un solo objeto
 * (UseLlamaModel, en useLlamaModel.types.ts) y conecta los módulos que hacen
 * el trabajo con el estado de React.
 *
 * - lib/turn: el turno, del mensaje del usuario a la respuesta.
 * - lib/engines: los motores (gguf, litert, remote).
 * - lib/models: los archivos de modelos y sus mmproj.
 * - lib/chats: guardar, abrir y borrar conversaciones.
 * - lib/prompt: el system prompt y la petición.
 * - lib/search: la búsqueda web.
 * - lib/lifecycle: el arranque, el segundo plano y el servicio en primer plano.
 *
 * Lo que queda aquí es lo que vive en React: cargar y soltar el modelo con su
 * estado visible, los avisos previos a cargar, y guardar el turno en curso.
 */

import {useState, useRef, useEffect, useCallback} from 'react';
import {AppState, Platform} from 'react-native';
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import DeviceInfo from 'react-native-device-info';
import type {
  ChatEngine,
  ChatMessage,
  ChatRequest,
  ChatResult,
  FileRef,
  StopReason,
} from '../lib/chat/types';
import {readAvailableMemory, readMemoryInfo} from '../lib/deviceMemory';
import {
  AUTO_CTX_MIN,
  ggufEngineOf,
  loadLocalEngine,
  type LocalEngine,
} from '../lib/engines/gguf';
import {
  deleteMmprojIfUnused,
  deleteModelFiles,
  ensureModelCopy,
  fileSizeOf,
  forgetMmprojOf,
  fs,
  installedPath,
  listInstalledModels,
  looksLikeMmproj,
  mmprojPathFor,
  pickMmprojFor,
  purgeLegacyModelCache,
  modelFootprint,
  type InstalledModel,
} from '../lib/models';

export type {InstalledModel} from '../lib/models';
import {
  createTurnCoordinator,
  type GenerationStats,
  type TurnCoordinator,
} from '../lib/turn';

export type {GenerationStats} from '../lib/turn';
export {displayNameFromFileName, modelFileName} from '../lib/models';
import {
  isLiteRtModel,
  liteRtChoosesCpu,
  liteRtGpuStrain,
  loadLiteRtEngine,
  rememberLiteRtGpu,
  type GpuStrain,
  type LiteRtEngine,
} from '../lib/engines/litert';
import {
  planLiteRtLoad,
  planLoad,
  usableTotalBytes,
  type LoadPlan,
} from '../lib/engines/loadPlan';
import {fallbackEnginesFor, remoteEngineFor, remoteLabel} from '../lib/engines/remote';
import {deleteImages, sweepImages} from '../lib/images';
import {deleteAttachments, fileTexts, sweepAttachments} from '../lib/attachments';
import {catalogContextOf, displayModelId, providerTagOf} from '../lib/providers';
import {
  ejecutarBusqueda,
  leerEnlace,
  type SearchSource,
} from '../lib/search';
import {
  buildRequest,
  DEFAULT_SYSTEM_PROMPT,
  memoryForTurn,
  rememberNotice,
  replaceSystemPrompt,
  seedHistory,
  systemMessage,
} from '../lib/prompt';
import {forgetPrepared} from '../lib/engines/prepared';
import {
  generatingText,
  aliveText,
  backgroundAction,
  detectLowMemory,
  holdCpu,
  killedForMemory,
  loadingText,
  planBoot,
  readLastExit,
  releaseCpu,
  startKeepAlive,
  stopKeepAlive,
  updateKeepAlive,
} from '../lib/lifecycle';
import {
  clearActiveModel,
  beginModelLoad,
  clearModelRef,
  endModelLoad,
  hasGpuFailed,
  loadBackendChoice,
  loadActiveModel,
  loadMemory,
  addMemoryItem,
  loadProvider,
  loadModelRef,
  loadSettings,
  saveActiveModel,
  saveModelRef,
  saveSettings,
  type ActiveModel,
  type Settings,
} from '../lib/storage';
import {
  deleteSession,
  currentSessionId,
  imagesInUse,
  imagesOf,
  loadChatState,
  loadIndex,
  loadSession,
  openSession,
  rewindHistory,
  saveChatState,
  setSessionFavorite,
  startNewSession,
  type SessionOrigin,
  type StoredBlock,
  type StoredMessage,
  type TurnRef,
  leftDeviceOf,
} from '../lib/chats';

/* ─── Types ─── */

export type {
  ModelStatus,
  ContextUsage,
  ProcessMemory,
  MemoryShortfall,
  LoadOptions,
  UseLlamaModel,
} from './useLlamaModel.types';
import type {
  ModelStatus,
  ProcessMemory,
  MemoryShortfall,
  LoadOptions,
  UseLlamaModel,
} from './useLlamaModel.types';
import {tr} from '../lib/i18n';

// El motivo del corte es del contrato común: lo reporta cualquier motor.
export type {StopReason};
// La ventana automática la decide el motor local; se reexporta porque Ajustes
// la anuncia y no debe duplicar el criterio.
export {AUTO_CTX, AUTO_CTX_LOW} from '../lib/engines/gguf';
/** Un .litertlm que en GPU dejaría al teléfono sin reserva. */
export type {GpuStrain} from '../lib/engines/litert';

/* ─── Constants ─── */


/**
 * Valores de fábrica. El contexto en null es "automático": lo decide la RAM
 * del dispositivo en el motor local, como hasta ahora.
 */
export const DEFAULT_SETTINGS: Settings = {
  temperature: 0.7,
  contextTokens: null,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  // Apagado por defecto: en un teléfono el razonamiento se come la ventana y
  // el usuario espera por texto que no va a leer.
  enableThinking: false,
  // Activado: el caso normal es dejar la app un momento y volver, y perder el
  // contexto nativo cuesta una recarga entera del .gguf.
  keepAlive: true,
};

export {RAM_THRESHOLD} from '../lib/lifecycle';


/**
 * Cadencia mínima entre escrituras del turno a medio hacer.
 *
 * MMKV escribe síncrono en el hilo de JS: guardar por token convertiría cada
 * token en una copia del transcript entero. Dos segundos pierden, como mucho,
 * dos segundos de respuesta, mucho menos de lo que cuesta regenerarla.
 */
const PARTIAL_SAVE_MS = 2000;

/**
 * Ids fijos de los bloques a medias. Fijos a propósito: cada escritura
 * sustituye a la anterior en vez de acumular un bloque por volcado.
 */
const PARTIAL_TEXT_ID = 'partial-text';
const PARTIAL_REASONING_ID = 'partial-reasoning';


/* ─── Hook ─── */


export function useLlamaModel(): UseLlamaModel {
  // Lectura síncrona del almacén en el primer render, para que la UI pueda
  // pintar el transcript y el nombre del modelo sin un frame en blanco.
  const restoredRef = useRef<ReturnType<typeof loadChatState> | undefined>(
    undefined,
  );
  if (restoredRef.current === undefined) {
    restoredRef.current = loadChatState();
  }
  // Snapshot inmutable del arranque: solo sirve para pintar el primer render
  // y decidir qué levantar. La verdad de qué modelo responde es engineRef; la
  // del modelo persistido, loadActiveModel(). Un remoto cuyo proveedor ya no
  // existe no cuenta: el efecto de arranque suelta la referencia.
  const bootModelRef = useRef<ActiveModel | null | undefined>(undefined);
  if (bootModelRef.current === undefined) {
    const saved = loadActiveModel();
    bootModelRef.current =
      saved?.kind === 'remote' && !loadProvider(saved.providerId)
        ? null
        : saved;
  }
  const boot = bootModelRef.current;

  const [status, setStatus] = useState<ModelStatus>(
    // Un remoto no carga nada: está listo desde el primer render.
    boot?.kind === 'local' ? 'loading' : boot ? 'ready' : 'idle',
  );
  const [modelName, setModelName] = useState<string | null>(
    // El nombre es para enseñar; el id que viaja sale de activeModel.
    boot?.kind === 'local'
      ? boot.name
      : boot
      ? displayModelId(boot.model)
      : null,
  );
  const [activeModel, setActiveModelState] = useState<ActiveModel | null>(boot);
  const activeModelRef = useRef<ActiveModel | null>(boot);
  const setActiveModel = useCallback((next: ActiveModel | null) => {
    activeModelRef.current = next;
    setActiveModelState(next);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [loadProgress, setLoadProgress] = useState(0);
  const [gpuEnabled, setGpuEnabled] = useState(false);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [localRuntime, setLocalRuntime] = useState<'llama' | 'litert' | null>(
    null,
  );
  const [acceptsImages, setAcceptsImages] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [reducedLoad, setReducedLoad] = useState(false);
  const [memoryExit, setMemoryExit] =
    useState<UseLlamaModel['memoryExit']>(null);
  const [gpuChoice, setGpuChoice] = useState<UseLlamaModel['gpuChoice']>(null);
  const [memoryWarning, setMemoryWarning] = useState<MemoryShortfall | null>(
    null,
  );
  const [lowMemory, setLowMemory] = useState(true); // pessimistic default
  const [lastStats, setLastStats] = useState<GenerationStats | null>(null);
  const turnStatsRef = useRef<GenerationStats | null>(null);
  const turnStats = useCallback(() => turnStatsRef.current, []);
  const turnSourcesRef = useRef<SearchSource[] | null>(null);
  const turnSources = useCallback(() => turnSourcesRef.current, []);
  const keepSources = useCallback((sources: SearchSource[]) => {
    turnSourcesRef.current = sources;
  }, []);
  // El denominador es el n_ctx efectivo de la carga, que puede ser el de
  // reserva si el primario se quedó sin memoria.
  const [contextTotal, setContextTotal] = useState(() =>
    boot?.kind === 'remote' ? catalogContextOf(boot.providerId, boot.model) : 0,
  );
  const [contextUsed, setContextUsed] = useState(0);
  const [processMemory, setProcessMemory] = useState<ProcessMemory | null>(null);
  // Señal para que la UI recompute listModels(); isLoaded no se cachea.
  const [modelsVersion, setModelsVersion] = useState(0);

  // Ajustes: se leen una vez al montar y viven en estado + ref, porque los
  // consumen callbacks que no deben recrearse en cada cambio.
  const [settings, setSettings] = useState<Settings>(() =>
    loadSettings(DEFAULT_SETTINGS),
  );
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  /**
   * Si el contexto vivo acepta la plantilla jinja del propio .gguf. Lo prueba
   * el motor al cargar, no en cada completion: un modelo sin plantilla válida
   * cae a la ruta heredada en vez de dejar de funcionar.
   */
  const [usingJinja, setUsingJinja] = useState(true);
  /** Turnos que la ventana deslizante ha descartado; señal para la UI. */
  const [droppedTurns, setDroppedTurns] = useState(0);
  /** Generaciones cortadas al soltar el modelo en segundo plano. */
  const [stoppedInBackground, setStoppedInBackground] = useState(0);
  /** Señal de cambio de conversación, para que la pantalla repinte. */
  const [conversationVersion, setConversationVersion] = useState(0);
  const [currentConversationId, setCurrentConversationId] = useState(() =>
    currentSessionId(),
  );
  /** La conversación abierta ya salió del dispositivo; no vuelve a false. */
  const [conversationLeftDevice, setConversationLeftDevice] = useState(() =>
    leftDeviceOf(currentSessionId()),
  );
  const leftDeviceRef = useRef(conversationLeftDevice);
  leftDeviceRef.current = conversationLeftDevice;

  /** Motor que responde ahora mismo, o null si no hay modelo activo. */
  const engineRef = useRef<ChatEngine | null>(null);
  if (engineRef.current === null && boot?.kind === 'remote') {
    // Crear el motor remoto no toca la red: se puede hacer en el render.
    engineRef.current = remoteEngineFor(boot.providerId, boot.model);
  }
  /**
   * Sube con cada cambio de modelo. Una carga de .gguf que termina después de
   * que el usuario eligiera otro modelo se descarta en vez de pisarlo.
   */
  const selectionRef = useRef(0);
  /** Ruta del .gguf que está ahora en memoria; null con un remoto. */
  const currentModelPathRef = useRef<string | null>(
    boot?.kind === 'local' ? boot.path : null,
  );
  const messagesRef = useRef<ChatMessage[] | null>(null);
  if (messagesRef.current === null) {
    // El prompt de sistema no se persiste con el chat: se reinyecta aquí
    // desde los ajustes, así editarlo no toca las conversaciones guardadas.
    messagesRef.current = seedHistory(
      settingsRef.current.systemPrompt,
      (restoredRef.current?.messages ?? []) as ChatMessage[],
    );
  }
  const lowMemoryRef = useRef(true);
  /** El nombre del modelo se guarda con la conversación, para el historial. */
  const modelNameRef = useRef<string | null>(modelName);
  modelNameRef.current = modelName;
  /** Transcript de la conversación recién abierta, para que la UI lo recoja. */
  const blocksRef = useRef<StoredBlock[]>(restoredRef.current?.blocks ?? []);

  /* ── Memoria del proceso ── */

  const refreshProcessMemory = useCallback(async () => {
    try {
      const [usedBytes, totalBytes] = await Promise.all([
        DeviceInfo.getUsedMemory(),
        DeviceInfo.getTotalMemory(),
      ]);
      setProcessMemory({usedBytes, totalBytes});
    } catch {
      // Sin lectura fiable: se deja el valor anterior.
    }
  }, []);

  /* ── El turno ── */

  /**
   * El coordinador del turno (lib/turn). Se crea una vez: lo que necesita
   * del hook lo lee de refs en el momento, nunca de una captura vieja.
   */
  const turnRef = useRef<TurnCoordinator | null>(null);
  if (!turnRef.current) {
    turnRef.current = createTurnCoordinator({
      engine: () => engineRef.current,
      history: {
        get: () => messagesRef.current ?? [],
        set: messages => {
          messagesRef.current = messages;
        },
      },
      lowMemory: () => lowMemoryRef.current,
      requestOptions: () => settingsRef.current,
      search: (query, options) => ejecutarBusqueda(query, options, keepSources),
      readLink: leerEnlace,
      fileTexts: paths => fileTexts(paths),
      modelName: () => modelNameRef.current,
      fallbacks: () => fallbackEnginesFor(engineRef.current),
      engineLabel: remoteLabel,
      memory: engine => memoryForTurn(loadMemory(), engine.kind === 'remote'),
      remember: fact => {
        const refusal = addMemoryItem(fact, 'ia');
        console.info(`[recordar] ${refusal ?? 'guardado'}: ${fact}`);
        return rememberNotice(refusal, fact);
      },
      onDropped: count => {
        // La UI lo anuncia: perder turnos en silencio es lo que hacía que
        // el modelo olvidara el código que acababa de escribir.
        setDroppedTurns(n => n + count);
      },
      onStats: (stats, contextTokens) => {
        turnStatsRef.current = stats;
        setLastStats(stats);
        if (stats && contextTokens !== undefined) {
          setContextUsed(contextTokens);
        }
      },
      onStart: (engine, kind) => {
        const local = engine.kind === 'local';
        setStatus('generating');
        if (local && settingsRef.current.keepAlive) {
          // El servicio impide que nos maten; el wake lock impide que la CPU
          // se duerma con la pantalla apagada, que es lo que para la
          // generación. Un remoto no retiene nada que proteger.
          holdCpu();
          updateKeepAlive(generatingText());
        }
        if (kind !== 'turn') {
          return;
        }
        if (!local && !leftDeviceRef.current) {
          // Se apunta antes de enviar: aunque el turno falle, la
          // conversación ya viajó al proveedor.
          leftDeviceRef.current = true;
          setConversationLeftDevice(true);
        }
        turnStatsRef.current = null;
        turnSourcesRef.current = null;
      },
      onEnd: (engine, kind) => {
        const local = engine.kind === 'local';
        if (local) {
          releaseCpu();
          updateKeepAlive(aliveText(modelNameRef.current));
        }
        if (engineRef.current) {
          setStatus('ready');
        }
        if (local && kind === 'turn') {
          refreshProcessMemory();
        }
      },
    });
  }
  const turn = turnRef.current;

  /** Modelo soltado a propósito al salir, para recargarlo al volver. */
  const autoReleasedRef = useRef<{path: string; name: string} | null>(null);

  /** Detiene la generación en curso y espera a que cierre. Nunca lanza. */
  const settleGeneration = useCallback(async () => {
    if (!turn.busy) {
      return;
    }
    // Se toma antes de esperar: lo que hay que ver terminar es la completion
    // de este motor, aunque alguien suelte la referencia entretanto.
    const engine = engineRef.current;
    try {
      await engine?.stop();
    } catch {
      // Ya estaba parada.
    }
    try {
      // Solo la completion nativa en vuelo: liberar el contexto con la
      // generación dentro de llama.cpp es una carrera.
      await engine?.whenIdle();
    } catch {
      // El error del turno lo gestiona quien lo lanzó.
    }
  }, [turn]);

  /* ── Persistencia del chat ── */

  /** Con qué se habló, para el historial: proveedor y si salió del equipo. */
  const originOf = useCallback(() => {
    const engine = engineRef.current;
    const local =
      engine?.kind === 'local' ? (engine as LocalEngine | LiteRtEngine) : null;
    return {
      provider: providerTagOf(activeModelRef.current),
      engine: local
        ? {runtime: local.runtime, backend: local.gpu ? 'gpu' : 'cpu'}
        : null,
      leftDevice: leftDeviceRef.current,
    } satisfies SessionOrigin;
  }, []);

  const persistChat = useCallback(
    (blocks: StoredBlock[]) => {
      blocksRef.current = blocks;
      saveChatState(
        blocks,
        (messagesRef.current ?? []) as StoredMessage[],
        modelNameRef.current,
        originOf(),
      );
    },
    [originOf],
  );

  const lastPartialRef = useRef(0);
  const persistPartial = useCallback(
    (blocks: StoredBlock[], text: string, reasoning: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastPartialRef.current < PARTIAL_SAVE_MS) {
        return;
      }
      lastPartialRef.current = now;
      blocksRef.current = blocks;

      // Lo escrito hasta ahora va como bloque aparte y NO como mensaje: un
      // turno cortado a mitad de frase no debe volver al contexto del modelo.
      // La pregunta sí está en messagesRef: se apunta al enviarse.
      const live: StoredBlock[] = [...blocks];
      if (reasoning) {
        live.push({
          id: PARTIAL_REASONING_ID,
          kind: 'reasoning',
          text: reasoning,
          partial: true,
        });
      }
      if (text) {
        live.push({id: PARTIAL_TEXT_ID, kind: 'text', text, partial: true});
      }
      saveChatState(
        live,
        (messagesRef.current ?? []) as StoredMessage[],
        modelNameRef.current,
        originOf(),
      );
    },
    [originOf],
  );

  /* ── Carga de un modelo ya instalado ── */

  const loadModelFromPath = useCallback(
    async (path: string, name: string, options: LoadOptions = {}): Promise<void> => {
      const selection = ++selectionRef.current;
      const loadStarted = Date.now();
      setStatus('loading');
      setLoadProgress(0);
      setModelName(name);
      setError(null);
      setMemoryExit(null);
      setGpuChoice(null);
      setActiveModel({
        kind: 'local',
        path,
        name,
        sizeBytes: loadModelRef()?.path === path ? loadModelRef()!.sizeBytes : 0,
      });

      // El servicio entra con la carga, no al terminarla. El pico de memoria
      // está al final de la carga, y sin servicio la app es un proceso más en
      // segundo plano en cuanto se apaga la pantalla o el usuario sale: el
      // lmkd la mataba justo ahí, cerca del 100 %.
      if (settingsRef.current.keepAlive) {
        startKeepAlive(loadingText(name));
      }

      // Si la carga anterior de este archivo cerró la app, esta va directo
      // al modo reducido: el primario no avisa antes de tumbar el proceso.
      const safe = beginModelLoad(path) > 0;
      // Lo libre se lee ahora, con el modelo anterior ya soltado: es lo que
      // decide si cabe la copia reordenada de los pesos.
      const [availBytes, fileBytes, mmprojPath] = await Promise.all([
        readAvailableMemory(),
        fileSizeOf(path),
        isLiteRtModel(path) ? Promise.resolve(null) : mmprojPathFor(path),
      ]);
      // El lector se suma al modelo: la estimación de memoria cuenta los dos.
      const mmprojBytes = mmprojPath ? (await fileSizeOf(mmprojPath)) ?? 0 : 0;
      // Lo que ocupará en memoria, sin las tablas que se leen por filas (ver
      // models/footprint).
      const footprint = fileBytes != null ? await modelFootprint(path, fileBytes) : null;
      const modelBytes = footprint ? footprint.bytes + mmprojBytes : null;
      // CPU elegida por el usuario en el aviso de GPU (ahora o antes).
      const chosenCpu = isLiteRtModel(path) && liteRtChoosesCpu(path, options.cpu);
      let engine: LocalEngine | LiteRtEngine;
      try {
        engine = isLiteRtModel(path)
          ? await loadLiteRtEngine(path, {
              lowMemory: lowMemoryRef.current,
              contextTokens: settingsRef.current.contextTokens,
              safe,
              gpuFailed: chosenCpu || hasGpuFailed(path),
              modelBytes,
              availBytes,
            })
          : await loadLocalEngine(
              path,
              {
                lowMemory: lowMemoryRef.current,
                contextTokens: settingsRef.current.contextTokens,
                safe,
                modelBytes,
                availBytes,
                experts: footprint?.experts,
                mmprojPath,
              },
              setLoadProgress,
            );
      } catch (err) {
        // Sin modelo no hay nada que sostener. Si entretanto se eligió otro,
        // el servicio es de esa carga y se queda.
        if (selection === selectionRef.current) {
          stopKeepAlive();
        }
        console.warn(
          `[modelo] falló la carga de ${name}: ${(err as any)?.message ?? err}`,
        );
        throw err;
      } finally {
        // Un error que llegó hasta aquí no cerró la app: la marca sobra.
        endModelLoad();
      }
      if (selection !== selectionRef.current) {
        // Mientras se mapeaba, el usuario eligió otro modelo: este sobra.
        await engine.release().catch(() => {});
        return;
      }
      setUsingJinja(engine.usingJinja);

      engineRef.current = engine;
      currentModelPathRef.current = path;
      // El denominador es el n_ctx efectivo, que puede ser el de reserva.
      setContextTotal(engine.contextTokens);
      setContextUsed(0);
      setGpuEnabled(engine.gpu);
      setLocalRuntime(engine.runtime);
      setAcceptsImages(engine.acceptsImages === true);
      const lostVision = engine.runtime === 'llama' ? engine.visionError : null;
      setVisionError(lostVision);
      if (lostVision) {
        console.warn(`[modelo] el lector de imágenes no cargó: ${lostVision}`);
      }
      if (engine.runtime === 'litert') {
        rememberLiteRtGpu(path, engine);
      }
      setGpuError(engine.runtime === 'litert' ? engine.gpuError : null);
      setReducedLoad(safe);
      // Se carga igual: el aviso dice a qué atenerse, no decide por el usuario.
      // Tras elegir CPU en el aviso de GPU, no: la estimación es la de GPU
      // (el 80 % del archivo; E2B en CPU usó el 62 %), E4B en CPU aguantó sin
      // problemas (2026-12-10), y decir «puede cerrarse» justo después de
      // elegir lo estable confunde.
      const {fits, needBytes, availBytes: free} = engine.memory;
      // Si ni así cabe, el aviso que importa es el de la memoria.
      const fromStorage = fits && 'fromStorage' in engine.memory && engine.memory.fromStorage;
      setMemoryWarning(
        (!fits || fromStorage) && free != null && !(chosenCpu && !engine.gpu)
          ? {needBytes, availBytes: free, ...(fromStorage && {fromStorage})}
          : null,
      );
      setLoadProgress(100);
      setStatus('ready');
      setModelsVersion(v => v + 1);
      console.info(
        `[modelo] cargado ${name} · ${engine.runtime} · ${engine.gpu ? 'gpu' : 'cpu'} · ` +
          `ctx ${engine.contextTokens} · ${((Date.now() - loadStarted) / 1000).toFixed(1)} s` +
          (free != null ? ` · libre ${Math.round(free / 1024 ** 2)} MB` : '') +
          (safe ? ' · modo reducido' : '') +
          (engine.acceptsImages ? ' · lee imágenes' : ''),
      );
      refreshProcessMemory();
      if (settingsRef.current.keepAlive) {
        startKeepAlive(aliveText(name));
      }
      if (engine.runtime === 'llama') {
        // Las instrucciones se leen ahora, mientras el usuario escribe, tal
        // como irán en su mensaje.
        const instructions = () =>
          buildRequest([systemMessage(settingsRef.current.systemPrompt)], {
            ...settingsRef.current,
            memory: memoryForTurn(loadMemory(), false)?.prompt,
          });
        const sent = instructions();
        engine.prepare(sent).then(() => {
          // La memoria cambió mientras se leían: lo guardado lleva la de antes.
          if (instructions().messages[0].content !== sent.messages[0].content) {
            forgetPrepared();
          }
        });
      }
    },
    [refreshProcessMemory, setActiveModel],
  );

  /**
   * Deja el hook mirando a otra conversación: contexto del LLM, transcript y
   * contadores del turno. El modelo cargado no se toca.
   */
  const adopt = useCallback((restored: StoredMessage[], blocks: StoredBlock[]) => {
    // El prompt de sistema se vuelve a sembrar desde los ajustes: cambiar de
    // conversación no significa quedarse sin instrucciones.
    messagesRef.current = seedHistory(
      settingsRef.current.systemPrompt,
      restored as ChatMessage[],
    );
    blocksRef.current = blocks;
    setDroppedTurns(0);
    setContextUsed(0);
    setLastStats(null);
    // Se lee después de que el almacén haya movido la conversación abierta.
    const id = currentSessionId();
    setCurrentConversationId(id);
    const left = leftDeviceOf(id);
    leftDeviceRef.current = left;
    setConversationLeftDevice(left);
    setConversationVersion(v => v + 1);
  }, []);

  // ── On-boot: RAM, limpieza de copias huérfanas y restauración del modelo ──
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const low = await detectLowMemory();
      if (low !== null) {
        lowMemoryRef.current = low;
        if (!cancelled) {
          setLowMemory(low);
        }
      }

      await purgeLegacyModelCache();

      const exit = await readLastExit();
      // Abrir la app empieza una conversación en blanco, pero si Android la
      // cerró por memoria el usuario no se fue: vuelve la de antes.
      if (!cancelled && killedForMemory(exit) && (messagesRef.current?.length ?? 0) <= 1) {
        const last = loadIndex().sessions.reduce<{id: string; updatedAt: number} | null>(
          (best, m) => (!best || m.updatedAt > best.updatedAt ? m : best),
          null,
        );
        if (last) {
          console.info('[memoria] el proceso anterior murió por memoria: vuelve la última conversación');
          const state = openSession(last.id);
          adopt(state?.messages ?? [], state?.blocks ?? []);
        }
      }

      const plan = await planBoot(
        bootModelRef.current ?? null,
        {
          contextTokens: settingsRef.current.contextTokens,
          lowMemory: lowMemoryRef.current,
          exit,
        },
        () => cancelled,
      );
      if (plan.kind === 'load') {
        try {
          await loadModelFromPath(plan.path, plan.name);
        } catch (err: any) {
          if (!cancelled) {
            setError(err?.message || tr('carga.no_se_pudo_recargar_el'));
            setStatus('error');
          }
        }
        return;
      }
      if (cancelled) {
        return;
      }
      switch (plan.kind) {
        case 'missing':
          setModelName(null);
          setActiveModel(null);
          setStatus('idle');
          break;
        case 'crashed':
          setError(
            tr('carga.cerro_la_app_al_cargarse', {nombre: plan.name}),
          );
          setStatus('error');
          break;
        case 'memoryExit':
          setModelName(null);
          setStatus('idle');
          setMemoryExit({name: plan.name, path: plan.path, sizeBytes: plan.sizeBytes});
          break;
        case 'gpuChoice':
          setModelName(null);
          setStatus('idle');
          setGpuChoice({
            name: plan.name,
            path: plan.path,
            sizeBytes: plan.sizeBytes,
            needBytes: plan.needBytes,
            gpuOnly: plan.gpuOnly,
          });
          break;
      }
    })();

    return () => {
      cancelled = true;
      stopKeepAlive();
      const engine = engineRef.current;
      if (engine) {
        // El archivo del modelo se conserva: el borrado es explícito.
        engine.release().catch(() => {});
      }
    };
  }, [loadModelFromPath, setActiveModel, adopt]);

  // ── Segundo plano (ver lib/lifecycle/background) ──
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      const action = backgroundAction(state === 'active', {
        pendingReload: autoReleasedRef.current !== null,
        keepAlive: settingsRef.current.keepAlive,
        localLoaded: engineRef.current !== null && currentModelPathRef.current !== null,
      });
      if (action === 'reload') {
        const pending = autoReleasedRef.current!;
        autoReleasedRef.current = null;
        loadModelFromPath(pending.path, pending.name).catch((err: any) => {
          setError(err?.message || tr('carga.no_se_pudo_recargar_el_modelo'));
          setStatus('error');
        });
        return;
      }
      if (action !== 'release') {
        return;
      }

      const path = currentModelPathRef.current!;
      const name = modelNameRef.current ?? path;
      const wasGenerating = turn.busy;
      // Se apunta antes de soltar: si el sistema nos mata durante el proceso,
      // el arranque en frío recarga igual desde la referencia persistida.
      autoReleasedRef.current = {path, name};

      const releaseForBackground = async () => {
        await settleGeneration();
        const engine = engineRef.current;
        engineRef.current = null;
        try {
          await engine?.release();
        } catch {
          // Ya liberado.
        }
        setContextUsed(0);
        setLoadProgress(0);
        setStatus('idle');
        setModelsVersion(v => v + 1);
        if (wasGenerating) {
          setStoppedInBackground(n => n + 1);
        }
      };
      releaseForBackground();
    });
    return () => sub.remove();
  }, [loadModelFromPath, settleGeneration, turn]);

  // ── Liberar el contexto (el .gguf permanece en disco) ──
  const releaseModel = useCallback(async () => {
    await settleGeneration();
    stopKeepAlive();

    if (engineRef.current) {
      try {
        await engineRef.current.release();
      } catch {
        // Context already released.
      }
      engineRef.current = null;
    }

    // Liberar el modelo no borra la conversación: el transcript y el contexto
    // siguen siendo del usuario y se reaprovechan si vuelve a cargar uno.
    turn.forceIdle();
    currentModelPathRef.current = null;
    selectionRef.current += 1;
    setContextTotal(0);
    setContextUsed(0);
    clearActiveModel();
    setActiveModel(null);
    setModelsVersion(v => v + 1);
    refreshProcessMemory();
    setModelName(null);
    setGpuEnabled(false);
    setGpuError(null);
    setLocalRuntime(null);
    setAcceptsImages(false);
    setMemoryWarning(null);
    setLoadProgress(0);
    setError(null);
    setStatus('idle');
    autoReleasedRef.current = null;
  }, [refreshProcessMemory, settleGeneration, setActiveModel, turn]);

  // ── ¿Cabe? Para avisar antes de cargar ──
  const checkModelFit = useCallback(
    async (sizeBytes: number, path?: string): Promise<MemoryShortfall | null> => {
      const info = await readMemoryInfo();
      const free = info?.availBytes ?? null;
      if (free == null || !(sizeBytes > 0)) {
        return null;
      }
      // Con la CPU elegida no se avisa: la estimación es la de GPU (ver el
      // aviso tras la carga en loadModelFromPath).
      if (path && isLiteRtModel(path) && loadBackendChoice(path) === 'cpu') {
        return null;
      }
      // El modelo cargado se suelta antes de mapear el nuevo: lo suyo cuenta.
      const current = engineRef.current;
      const released =
        current?.kind === 'local'
          ? (current as LocalEngine | LiteRtEngine).memory.releasableBytes
          : 0;
      const availBytes = free + released;
      // Con la ventana más chica que usaría el automático: si ni así cabe, avisa.
      const nCtx = settingsRef.current.contextTokens ?? AUTO_CTX_MIN;
      const footprint = path ? await modelFootprint(path, sizeBytes) : null;
      const memory = {modelBytes: footprint?.bytes ?? sizeBytes, availBytes, nCtx};
      const plan =
        path && isLiteRtModel(path) ? planLiteRtLoad(memory) : planLoad(memory);
      if (plan.fits) {
        return null;
      }
      const usable = info?.totalBytes ? usableTotalBytes(info.totalBytes) : 0;
      if (plan.needBytes <= usable) {
        return {needBytes: plan.needBytes, availBytes, fitsAfterClosing: true};
      }
      // Entero no cabe ni cerrando apps: un MoE puede ir sin todos sus expertos.
      const partial: Pick<LoadPlan, 'needBytes' | 'fits' | 'fromStorage'> = footprint?.experts
        ? planLoad({...memory, experts: footprint.experts})
        : plan;
      return {
        needBytes: partial.needBytes,
        availBytes,
        fitsAfterClosing: !partial.fits && partial.needBytes <= usable,
        fromStorage: partial.fits ? partial.fromStorage : undefined,
      };
    },
    [],
  );

  const checkGpuStrain = useCallback(
    async (sizeBytes: number, path: string): Promise<GpuStrain | null> => {
      // Ya elegido: no se pregunta otra vez. Se cambia con la pulsación
      // larga en modelos.
      if (loadBackendChoice(path) !== null) {
        return null;
      }
      return liteRtGpuStrain(
        sizeBytes,
        path,
        settingsRef.current.contextTokens,
        lowMemoryRef.current,
      );
    },
    [],
  );

  // ── Activar un modelo remoto ──
  const selectRemoteModel = useCallback(
    async (providerId: string, modelId: string) => {
      const selection = ++selectionRef.current;
      const provider = loadProvider(providerId);
      if (!provider) {
        setError(tr('comun.ese_proveedor_ya_no_existe'));
        setStatus('error');
        return;
      }
      // Lo local se suelta entero: contexto, servicio y wake lock.
      await settleGeneration();
      const previous = engineRef.current;
      engineRef.current = null;
      if (previous?.kind === 'local') {
        stopKeepAlive();
      }
      try {
        await previous?.release();
      } catch {
        // Ya liberado.
      }
      if (selection !== selectionRef.current) {
        return;
      }
      currentModelPathRef.current = null;
      autoReleasedRef.current = null;
      turn.forceIdle();

      engineRef.current = remoteEngineFor(providerId, modelId);
      const active: ActiveModel = {kind: 'remote', providerId, model: modelId};
      saveActiveModel(active);
      setActiveModel(active);
      setModelName(displayModelId(modelId));
      setError(null);
      setGpuEnabled(false);
      setGpuError(null);
      setLocalRuntime(null);
      setAcceptsImages(false);
      setLoadProgress(0);
      setLastStats(null);
      setContextTotal(catalogContextOf(providerId, modelId));
      setContextUsed(0);
      setModelsVersion(v => v + 1);
      setStatus('ready');
    },
    [settleGeneration, setActiveModel, turn],
  );

  // ── Cargar un modelo instalado por su ruta ──
  const loadModelByPath = useCallback(
    async (path: string, name: string, options?: LoadOptions) => {
      if (engineRef.current) {
        try {
          await engineRef.current.release();
        } catch {
          // Ya liberado.
        }
        engineRef.current = null;
      }
      try {
        await loadModelFromPath(path, name, options);
        let sizeBytes = 0;
        try {
          sizeBytes = Number((await fs.stat(path)).size) || 0;
        } catch {
          // Sin tamaño fiable; la referencia sirve igual.
        }
        saveModelRef({path, name, sizeBytes});
      } catch (err: any) {
        setError(err?.message || tr('carga.error_desconocido_al_cargar_el'));
        setStatus('error');
      }
    },
    [loadModelFromPath],
  );

  // ── Elegir e instalar un modelo ──
  const pickAndLoadModel = useCallback(async () => {
    if (status === 'picking' || status === 'loading') {
      return;
    }

    const hadContext = engineRef.current !== null;
    setStatus('picking');
    setError(null);

    try {
      // Sin `copyTo`: el picker duplicaba el .gguf entero en caché antes de
      // que nosotros lo copiásemos otra vez. Copiamos una sola vez, nosotros.
      // pick() devuelve siempre un array; sin allowMultiSelection trae uno.
      const [result] = await pick({
        type: Platform.OS === 'android' ? ['*/*'] : ['public.data'],
      });

      const fileName = result.name || 'model.gguf';
      const lower = fileName.toLowerCase();
      if (looksLikeMmproj(fileName)) {
        setError(
          tr('carga.ese_archivo_es_un_lector'),
        );
        setStatus('error');
        return;
      }
      if (!lower.endsWith('.gguf') && !isLiteRtModel(lower)) {
        setError(tr('carga.el_archivo_seleccionado_no_es'));
        setStatus('error');
        return;
      }

      setStatus('loading');
      setLoadProgress(0);
      setModelName(fileName);

      const modelPath = await ensureModelCopy(
        result.uri,
        fileName,
        result.size ?? null,
      );

      // Solo ahora se suelta el modelo anterior: si la copia falla,
      // la sesión en curso sigue viva.
      if (hadContext && engineRef.current) {
        try {
          await engineRef.current.release();
        } catch {
          // Ya liberado.
        }
        engineRef.current = null;
      }

      await loadModelFromPath(modelPath, fileName);
      saveModelRef({
        path: modelPath,
        name: fileName,
        sizeBytes: result.size ?? 0,
      });
    } catch (err: any) {
      if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) {
        setStatus(engineRef.current ? 'ready' : 'idle');
        setModelName(engineRef.current ? modelName : null);
        return;
      }
      setError(err?.message || tr('carga.error_desconocido_al_cargar_el'));
      setStatus('error');
    }
  }, [status, modelName, loadModelFromPath]);

  // ── Gestión de modelos instalados ──
  const listModels = useCallback(
    (): Promise<InstalledModel[]> => listInstalledModels(currentModelPathRef.current),
    [],
  );

  const deleteModel = useCallback(
    async (fileName: string) => {
      // fileName llega tal cual está en disco (InstalledModel.fileName): no se
      // reconstruye a partir del nombre visible, que perdió el discriminante.
      const path = installedPath(fileName);

      // Se consulta el almacén, no una ref que pueda haber quedado obsoleta
      // tras cambiar de modelo.
      if (currentModelPathRef.current === path) {
        await releaseModel();
      } else if (loadModelRef()?.path === path) {
        // No está en memoria pero sí es el modelo que se recargaría al
        // arrancar: hay que soltar la referencia o apuntaría a un hueco.
        clearModelRef();
      }

      await deleteModelFiles(fileName);
      setModelsVersion(v => v + 1);
    },
    [releaseModel],
  );

  const attachMmproj = useCallback(async (model: InstalledModel) => {
    const dest = await pickMmprojFor(model.fileName);
    if (!dest) {
      return false;
    }
    const engine = ggufEngineOf(engineRef.current);
    if (engine && currentModelPathRef.current === model.path) {
      const ok = await engine.setVision(dest);
      setAcceptsImages(ok);
      setVisionError(engine.visionError);
      if (!ok) {
        throw new Error(tr('carga.el_lector_no_cargo', {detalle: engine.visionError ?? tr('carga.sin_detalle')}));
      }
    }
    setModelsVersion(v => v + 1);
    return true;
  }, []);

  const detachMmproj = useCallback(async (model: InstalledModel) => {
    const mmproj = forgetMmprojOf(model.fileName);
    const engine = ggufEngineOf(engineRef.current);
    if (engine && currentModelPathRef.current === model.path) {
      await engine.setVision(null);
      setAcceptsImages(false);
      setVisionError(null);
    }
    if (mmproj) {
      await deleteMmprojIfUnused(mmproj);
    }
    setModelsVersion(v => v + 1);
  }, []);

  // ── Ajustes ──
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    // Fuera del actualizador: `setSettings` puede ejecutarse dos veces y
    // arrancar servicios desde ahí sería un efecto secundario escondido.
    // El servicio solo sostiene un .gguf: con un remoto no hay nada que
    // mantener vivo.
    if (patch.keepAlive === true && engineRef.current?.kind === 'local') {
      startKeepAlive(aliveText(modelNameRef.current));
    } else if (patch.keepAlive === false) {
      stopKeepAlive();
    }
    setSettings(prev => {
      const next = {...prev, ...patch};
      settingsRef.current = next;
      saveSettings(next, DEFAULT_SETTINGS.systemPrompt);
      // El system prompt vive en la posición 0 del historial: se sustituye en
      // sitio para que el cambio valga ya en la siguiente generación, sin
      // tocar los turnos que hay debajo.
      replaceSystemPrompt(messagesRef.current, next.systemPrompt);
      return next;
    });
  }, []);

  // ── Conversación ──


  // Al arrancar, las copias de imágenes que ya no usa ninguna conversación
  // (descartadas por el tope del historial o recortadas) se borran. Un poco
  // después, para no competir con la carga del modelo.
  useEffect(() => {
    const timer = setTimeout(() => {
      const inUse = imagesInUse();
      if (inUse) {
        sweepImages(inUse).then(n => {
          if (n > 0) {
            console.info(`[imagenes] ${n} sin conversación, borradas`);
          }
        });
        sweepAttachments(inUse).then(n => {
          if (n > 0) {
            console.info(`[adjunto] ${n} sin conversación, borrados`);
          }
        });
      }
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  const newConversation = useCallback(() => {
    startNewSession();
    adopt([], []);
  }, [adopt]);

  const openConversation = useCallback(
    (id: string) => {
      const state = openSession(id);
      adopt(state?.messages ?? [], state?.blocks ?? []);
    },
    [adopt],
  );


  const deleteConversation = useCallback(
    (id: string) => {
      const wasOpen = id === currentSessionId();
      // Las imágenes y los documentos adjuntos son copias propias: se van con la conversación.
      const images = imagesOf(loadSession(id)?.blocks ?? []);
      deleteSession(id);
      deleteImages(images);
      deleteAttachments(images);
      if (wasOpen) {
        // deleteSession ya dejó una conversación en blanco como la abierta.
        adopt([], []);
      } else {
        setConversationVersion(v => v + 1);
      }
    },
    [adopt],
  );

  const setConversationFavorite = useCallback((id: string, favorite: boolean) => {
    setSessionFavorite(id, favorite);
    setConversationVersion(v => v + 1);
  }, []);

  const listConversations = useCallback(() => loadIndex(), []);
  const currentBlocks = useCallback(() => blocksRef.current, []);

  const hasConversation = useCallback(
    () => (messagesRef.current?.length ?? 0) > 1,
    [],
  );

  // ── Send message (streaming) ──
  const sendMessage = useCallback(
    (
      text: string,
      onToken: (token: string) => void,
      onSearchCommand?: (query: string) => void,
      onReasoning?: (accumulated: string) => void,
      images?: string[],
      turnId?: string,
      files?: FileRef[],
    ): Promise<string> =>
      turn.run({text, onToken, onSearchCommand, onReasoning, images, turnId, files}),
    [turn],
  );

  const rewindTo = useCallback((turns: TurnRef[], previous?: TurnRef) => {
    const before = messagesRef.current ?? [];
    const after = rewindHistory(before, turns, previous);
    console.info(
      `[editar] historial ${before.length} → ${after.length} mensajes · ${turns.length} turno(s) fuera`,
    );
    messagesRef.current = after;
  }, []);

  // ── Stop generation ──
  const completeAside = useCallback(
    (request: ChatRequest): Promise<ChatResult> => turn.aside(request),
    [turn],
  );

  const stopGeneration = useCallback(() => turn.stop(), [turn]);

  // ── Derived state ──
  const isInputBlocked =
    status === 'picking' || status === 'loading' || status === 'generating';

  return {
    status,
    modelName,
    error,
    loadProgress,
    gpuEnabled,
    gpuError,
    localRuntime,
    acceptsImages,
    reducedLoad,
    memoryWarning,
    memoryExit,
    gpuChoice,
    lowMemory,
    checkModelFit,
    checkGpuStrain,
    pickAndLoadModel,
    sendMessage,
    rewindTo,
    stopGeneration,
    completeAside,
    releaseModel,
    lastStats,
    turnStats,
    turnSources,
    // En remoto, sin cuenta del proveedor no hay ocupación que enseñar.
    contextUsage:
      contextTotal > 0 && (activeModel?.kind !== 'remote' || contextUsed > 0)
        ? {used: contextUsed, total: contextTotal}
        : null,
    contextWindow: contextTotal,
    processMemory,
    refreshProcessMemory,
    listModels,
    modelsVersion,
    deleteModel,
    attachMmproj,
    detachMmproj,
    visionError,
    loadModelByPath,
    settings,
    updateSettings,

    usingJinja,
    droppedTurns,
    stoppedInBackground,
    newConversation,
    openConversation,
    deleteConversation,
    setConversationFavorite,
    listConversations,
    currentBlocks,
    conversationVersion,
    currentConversationId,
    hasConversation,

    initialBlocks: restoredRef.current?.blocks ?? [],
    persistChat,
    persistPartial,
    isInputBlocked,

    activeModel,
    activeProvider: providerTagOf(activeModel),
    conversationLeftDevice,
    selectRemoteModel,
  };
}
