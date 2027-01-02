/**
 * turn/coordinator
 *
 * El coordinador del turno. Recibe el mensaje del usuario y lo apunta en el
 * historial, decide si hay que buscar antes, arma la petición con el prompt,
 * llama al motor, reparte lo que llega (la prosa a la pantalla, el
 * razonamiento aparte, el [BUSCAR:…] al buscador), maneja la detención y el
 * recorte cuando la conversación no cabe, y deja la respuesta en el
 * historial para que la guarde el módulo de chats.
 *
 * No sabe nada de React: lo que necesita del resto de la app le llega en
 * `TurnDeps`, y lo que la pantalla tiene que saber, por sus avisos.
 */

import type {
  ChatDelta,
  ChatEngine,
  ChatMessage,
  ChatRequest,
  ChatResult,
  FileRef,
} from '../chat/types';
import {
  getMaxInteractions,
  REMOTE_MAX_INTERACTIONS,
  shrinkToFit,
  trimHistory,
} from '../chats';
import {readAvailableMemory} from '../deviceMemory';
import {readTemperature} from '../heat';
import {PROMPT_EXAMPLE_QUERIES} from '../prompt/defaults';
import {ProviderError, type ProviderErrorKind} from '../openai/errors';
import {buildRequest, type MemoryForTurn} from '../prompt';
import {
  CommandInterceptor,
  docNoSearchFeedback,
  docNoSearchMessage,
  failedFeedback,
  freshQuery,
  linkFailedFeedback,
  linkFeedback,
  linkHost,
  linkIn,
  releasedFeedback,
  searchAgainFeedback,
  searchFeedback,
  searchOptionsFor,
  windowFullFeedback,
  shouldSearchFirst,
  withResultsInQuestion,
  type SearchOptions,
} from '../search';
import {fileRequest, withFileNote} from '../export/request';
import {toStats, type GenerationStats} from './stats';
import {tr} from '../i18n';
import {appNotice} from '../segments';

/** Cada cuánto el registro anota la memoria libre mientras genera. */
const TURN_MEMORY_LOG_MS = 10_000;

/**
 * Fallos de un proveedor que dejan probar con el siguiente de la cadena de
 * respaldo, con lo que dice el aviso. La ventana llena tiene su propio
 * recorte, y una petición mal formada fallaría igual en otro.
 */
const fallbackReasons = (): Partial<Record<ProviderErrorKind, string>> => ({
  auth: tr('turno.clave_invalida'),
  credits: tr('turno.sin_saldo'),
  rateLimit: tr('turno.demasiadas_peticiones'),
  server: tr('turno.error_del_servidor'),
  network: tr('turno.sin_conexion'),
  timeout: tr('turno.no_respondio'),
});

/** El aviso del cambio de proveedor; lo escribe la app, como los de búsqueda. */
export function fallbackNotice(from: string, reason: string, to: string): string {
  return appNotice(tr('turno.fallo_sigue_con', {de: from, motivo: reason, a: to}));
}

/** Qué ocupa al motor: un turno de la conversación o una completion aparte. */
export type TurnKind = 'turn' | 'aside';

export interface TurnDeps {
  /** El motor cargado ahora. Puede cambiar a mitad de turno (una búsqueda). */
  engine(): ChatEngine | null;
  /** El historial en memoria: el system prompt en la posición 0 y los turnos. */
  history: {get(): ChatMessage[]; set(messages: ChatMessage[]): void};
  /** El id de la conversación abierta. */
  chatId?(): string;
  /** Equipo con poca RAM: menos turnos en la ventana de un modelo local. */
  lowMemory(): boolean;
  requestOptions(): {temperature: number; enableThinking: boolean};
  /** Busca y devuelve el texto para el modelo. Las fuentes las guarda quien busca. */
  search(query: string, options: SearchOptions): Promise<string>;
  /** El texto de los documentos adjuntos, por ruta (ver lib/attachments). */
  fileTexts?(paths: string[]): Promise<Map<string, string>>;
  /** Lee un enlace del usuario: el mensaje para el modelo y si se leyó. */
  readLink?(url: string, options: SearchOptions): Promise<{message: string; ok: boolean}>;
  /** Para el registro. */
  modelName(): string | null;
  /**
   * Remotos de respaldo, en orden, para cuando el del turno falla antes de
   * escribir. Solo se piden con un remoto, y al primer fallo.
   */
  fallbacks?(): ChatEngine[];
  /** "groq · llama-3.3-70b", para el aviso del cambio. */
  engineLabel?(engine: ChatEngine): string;
  /** La memoria del usuario para un turno de `engine`, o null si no va. */
  memory?(engine: ChatEngine): MemoryForTurn | null;
  /** Guarda un dato que pidió el modelo y devuelve el aviso para la UI. */
  remember?(fact: string): string;
  /** Mensajes que salieron de la ventana. */
  onDropped(count: number): void;
  /** Métricas de la respuesta que el usuario tiene delante; null si no valen. */
  onStats(stats: GenerationStats | null, contextTokens?: number): void;
  /** Antes de la primera completion, y al terminar pase lo que pase. */
  onStart(engine: ChatEngine, kind: TurnKind): void;
  onEnd(engine: ChatEngine, kind: TurnKind): void;
}

export interface TurnInput {
  text: string;
  /** Cada trozo visible, avisos de búsqueda incluidos. */
  onToken: (token: string) => void;
  /** Si está, la búsqueda la hace quien llama y no el coordinador. */
  onSearchCommand?: (query: string) => void;
  /** El razonamiento acumulado, si el modelo lo emite. */
  onReasoning?: (accumulated: string) => void;
  images?: string[];
  /** Documentos adjuntos: su texto va con el mensaje y queda en la conversación. */
  files?: FileRef[];
  /** El id del bloque del usuario: marca los mensajes del turno. */
  turnId?: string;
}

export interface TurnCoordinator {
  /** Un turno de la conversación. Devuelve el texto que se mostró. */
  run(input: TurnInput): Promise<string>;
  /** Una completion fuera de la conversación (el ajedrez), sin historial. */
  aside(request: ChatRequest): Promise<ChatResult>;
  /** Pide parar la completion en curso; el turno termina con lo escrito. */
  stop(): Promise<void>;
  /** Se cargó el modelo o se abrió un chat: recupera lo que ya se había leído. */
  opened(): Promise<void>;
  readonly busy: boolean;
  /** Se soltó el motor: lo que hubiera en curso ya no cuenta. */
  forceIdle(): void;
}

export function createTurnCoordinator(deps: TurnDeps): TurnCoordinator {
  let busy = false;
  /** El motor que responde ahora: el del turno, o uno de respaldo. */
  let running: ChatEngine | null = null;

  const textsOf = async (messages: ChatMessage[]): Promise<Map<string, string>> => {
    const paths = messages.flatMap(m => (m.role === 'user' ? m.files?.map(f => f.path) ?? [] : []));
    return paths.length > 0 && deps.fileTexts ? deps.fileTexts(paths) : new Map();
  };

  /** La conversación como irá en el próximo mensaje, recortada igual y sin él. */
  const requestAhead = (engine: ChatEngine, texts: Map<string, string>): ChatRequest => ({
    ...buildRequest(
      trimHistory(
        [...deps.history.get(), {role: 'user', content: ''}],
        getMaxInteractions(deps.lowMemory()),
        true,
      ).messages.slice(0, -1),
      {
        ...deps.requestOptions(),
        memory: deps.memory?.(engine)?.prompt,
        fileText: path => texts.get(path),
      },
    ),
    chat: deps.chatId?.(),
  });

  const run = async ({
    text,
    onToken,
    onSearchCommand,
    onReasoning,
    images,
    files,
    turnId,
  }: TurnInput): Promise<string> => {
    const turnEngine = deps.engine();
    if (!turnEngine) {
      throw new Error(tr('turno.no_hay_modelo_cargado'));
    }
    if (images?.length && !turnEngine.acceptsImages) {
      throw new Error(tr('turno.este_modelo_no_lee_imagenes'));
    }
    if (busy) {
      throw new Error(tr('turno.ya_hay_una_generacion_en'));
    }
    const origin = turnEngine.kind;
    const local = origin === 'local';

    busy = true;
    running = turnEngine;
    deps.onStart(turnEngine, 'turn');

    /** Trozos que entregó el motor en el turno, para el registro. */
    let turnDeltas = 0;
    const maxInteractions = local
      ? getMaxInteractions(deps.lowMemory())
      : REMOTE_MAX_INTERACTIONS;
    const pushMessage = (message: ChatMessage) => {
      if (!message.content) {
        return;
      }
      const tagged: ChatMessage =
        turnId && message.role !== 'system' ? {...message, turn: turnId} : message;
      const trimmed = trimHistory(
        [...deps.history.get(), tagged],
        maxInteractions,
        local,
      );
      deps.history.set(trimmed.messages);
      if (trimmed.dropped > 0) {
        // La UI lo anuncia: perder turnos en silencio es lo que hacía que
        // el modelo olvidara el código que acababa de escribir.
        deps.onDropped(trimmed.dropped);
      }
    };

    /**
     * La petición se arma en el momento de pedirla: la de seguimiento de una
     * búsqueda ya lleva los resultados, y un ajuste cambiado entretanto vale
     * desde la siguiente completion.
     */
    const memory = deps.memory?.(turnEngine) ?? null;
    // Un respaldo es remoto como el del turno: le vale el mismo permiso.
    const onRemember = memory?.canSave ? deps.remember : undefined;
    /** El texto de los documentos de la conversación, leído antes de la primera completion. */
    let texts = new Map<string, string>();
    const asked = fileRequest(text);
    const request = (): ChatRequest => {
      const built = buildRequest(deps.history.get(), {
        ...deps.requestOptions(),
        memory: memory?.prompt,
        fileText: path => texts.get(path),
      });
      return asked ? {...built, messages: withFileNote(built.messages, text, asked)} : built;
    };

    /**
     * Lo que escribe el modelo va al interceptor; el razonamiento, directo a
     * la UI. El motor ya entrega el contenido como delta y el razonamiento
     * acumulado, que es lo que consume cada uno.
     */
    const route = (target: CommandInterceptor) => (delta: ChatDelta) => {
      turnDeltas++;
      if (delta.reasoningSoFar) {
        onReasoning?.(delta.reasoningSoFar);
      }
      if (delta.content) {
        target.feed(delta.content);
      }
    };

    /**
     * Una completion que, si el proveedor dice que la conversación no cabe,
     * recorta los mensajes más antiguos y lo intenta una vez más antes de
     * rendirse. Solo si aún no se escribió nada: un turno a medias no se
     * repite por debajo del usuario.
     */
    const completeFitting = async (
      engine: ChatEngine,
      target: CommandInterceptor,
    ): Promise<ChatResult> => {
      try {
        return await engine.complete(request(), route(target));
      } catch (err) {
        if (
          !(err instanceof ProviderError) ||
          err.kind !== 'contextLength' ||
          target.getEmittedText() !== ''
        ) {
          throw err;
        }
        const cut = shrinkToFit(deps.history.get(), err.contextLimit);
        if (cut.dropped === 0) {
          throw new Error(
            tr('turno.ni_sin_historial_cabe_acorta', {motivo: err.message}),
          );
        }
        deps.history.set(cut.messages);
        // Se anuncia como cualquier otro recorte del historial.
        deps.onDropped(cut.dropped);
        try {
          return await engine.complete(request(), route(target));
        } catch (again) {
          if (again instanceof ProviderError && again.kind === 'contextLength') {
            throw new Error(
              tr('turno.tampoco_cabe_recortando_el_historial', {motivo: again.message}),
            );
          }
          throw again;
        }
      }
    };

    /** El que responde en este turno; cambia si el del turno falla. */
    let active = turnEngine;
    let chain: ChatEngine[] | null = null;
    const label = (engine: ChatEngine) => deps.engineLabel?.(engine) ?? tr('comun.el_proveedor');

    /**
     * Una completion que, si el proveedor falla antes de escribir nada,
     * sigue con el siguiente de la cadena de respaldo. El cambio vale para
     * el resto del turno (la respuesta tras una búsqueda) y no para el
     * siguiente. Devuelve también los avisos que escribió.
     */
    const complete = async (
      target: CommandInterceptor,
    ): Promise<{result: ChatResult; notice: string}> => {
      let notice = '';
      const tried: string[] = [];
      /**
       * Si falla el último, el error reemplaza lo escrito en pantalla, avisos
       * incluidos: el mensaje dice entonces qué se probó.
       */
      const giveUp = (err: unknown): unknown => {
        if (tried.length === 0 || !(err instanceof Error)) {
          return err;
        }
        const message = tr('turno.probe_y_fallaron_todos_el', {lista: [...tried, label(active)].join(', '), motivo: err.message});
        return err instanceof ProviderError
          ? new ProviderError(err.kind, message, {status: err.status})
          : new Error(message);
      };
      for (;;) {
        try {
          return {result: await completeFitting(active, target), notice};
        } catch (err) {
          const reason =
            err instanceof ProviderError ? fallbackReasons()[err.kind] : undefined;
          if (!reason || local || target.getEmittedText() !== '') {
            throw giveUp(err);
          }
          chain ??= deps.fallbacks?.() ?? [];
          const next = chain.shift();
          if (!next) {
            throw giveUp(err);
          }
          tried.push(label(active));
          console.info(
            `[proveedor] ${label(active)} falló (${reason}: ${(err as Error).message}) · ` +
              `sigue con ${label(next)}`,
          );
          const line = fallbackNotice(label(active), reason, label(next));
          onToken(line);
          notice += line;
          active = next;
          running = next;
        }
      }
    };

    // Una sola búsqueda por turno: en cuanto se captura una consulta,
    // esta referencia queda puesta y la completion de seguimiento corre
    // con la intercepción desactivada.
    let pendingQuery: string | null = null;
    const useBuiltInSearch = !onSearchCommand;

    const interceptor = new CommandInterceptor(
      onToken,
      useBuiltInSearch
        ? query => {
            // Un modelo chico copia el ejemplo del prompt tal cual: quería
            // buscar, así que se busca lo que preguntó el usuario.
            pendingQuery =
              PROMPT_EXAMPLE_QUERIES.includes(query.trim().toLowerCase()) ? freshQuery(text) : query;
            // Aborta la generación: la completion RESUELVE con
            // `interrupted: true`, no rechaza.
            active.stop().catch(() => {});
          }
        : onSearchCommand,
      {onRemember},
    );

    const searchOptions = searchOptionsFor(turnEngine);

    /**
     * La completion que responde con los resultados ya en el historial.
     * Una búsqueda por turno: si el modelo vuelve a escribir [BUSCAR:…]
     * no dispara nada, pero tampoco se muestra. Antes salía como texto
     * literal, y Gemma 4 E2B reincide justo cuando la búsqueda no trajo
     * nada, que es cuando menos se entiende.
     */
    const answerWithResults = async (uiPrefix: string): Promise<string> => {
      let searchedAgain = false;
      const followUp = new CommandInterceptor(
        onToken,
        () => {
          searchedAgain = true;
        },
        {onRemember},
      );
      const {result: followResult, notice} = await complete(followUp);
      let uiText = uiPrefix + notice;
      followUp.flush();
      if (searchedAgain && followUp.getEmittedText().trim() === '') {
        // Sin nada más que el comando, la respuesta quedaría en blanco.
        onToken(searchAgainFeedback());
        uiText += searchAgainFeedback();
      } else if (followResult.stopReason === 'contextFull' && followUp.getEmittedText().trim() === '') {
        // Sin esto quedaba una respuesta en blanco, sin decir por qué.
        onToken(windowFullFeedback());
        uiText += windowFullFeedback();
      }

      // Los timings son los de esta completion: es la respuesta que el
      // usuario tiene delante.
      deps.onStats(
        toStats(followResult, origin, followResult.interrupted),
        followResult.contextTokens,
      );

      pushMessage({role: 'assistant', content: followUp.getHistoryText()});
      return uiText + followUp.getEmittedText();
    };

    pushMessage({
      role: 'user',
      content: text,
      ...(images?.length ? {images} : {}),
      ...(files?.length ? {files} : {}),
    });
    // Los de este mensaje y los de antes: la conversación los sigue llevando.
    const filePaths = deps.history
      .get()
      .flatMap(m => (m.role === 'user' ? m.files?.map(f => f.path) ?? [] : []));
    if (filePaths.length > 0 && deps.fileTexts) {
      texts = await deps.fileTexts(filePaths);
    }

    // Para el registro (lib/logFile): cuándo empezó el turno y, con un
    // modelo local, la memoria libre mientras genera. Un cuelgue a mitad
    // de respuesta no deja la línea [turno] del final.
    console.info(
      `[turno] empieza · ${deps.modelName() ?? 'sin modelo'} · ` +
        `${text.length} car. · historial ${deps.history.get().length} mensajes` +
        (images?.length ? ` · ${images.length} imagen` : '') +
        (files?.length ? ` · ${files.map(f => `${f.name} (${f.chars} car.)`).join(', ')}` : ''),
    );
    const turnStarted = Date.now();
    const memoryLog = local
      ? setInterval(() => {
          Promise.all([readAvailableMemory(), readTemperature()]).then(([free, celsius]) =>
            console.info(
              `[memoria] generando ${Math.round((Date.now() - turnStarted) / 1000)} s · ` +
                `libre ${free != null ? Math.round(free / 1024 ** 2) : '?'} MB · ` +
                `${turnDeltas} trozos` +
                (celsius !== null ? ` · ${celsius.toFixed(1)} °C` : ''),
            ),
          );
        }, TURN_MEMORY_LOG_MS)
      : null;

    try {
      /* ── Enlace del usuario: la app lo lee antes de preguntar ── */

      // Con un documento en la conversación, la pregunta suele ser sobre él:
      // ni enlaces ni búsqueda previa. El modelo todavía puede pedir una.
      const attached = (images?.length ?? 0) > 0 || filePaths.length > 0;
      const link = useBuiltInSearch && !attached ? linkIn(text) : null;
      if (link && deps.readLink) {
        const reading = linkFeedback(linkHost(link));
        onToken(reading);
        const page = await deps.readLink(link, searchOptions);
        if (deps.engine() !== turnEngine) {
          onToken(releasedFeedback());
          return reading + releasedFeedback();
        }
        const merged = withResultsInQuestion(deps.history.get(), text, page.message);
        if (merged) {
          deps.history.set(merged);
        } else {
          pushMessage({role: 'user', content: page.message});
        }
        const failed = page.ok ? '' : linkFailedFeedback();
        if (failed) {
          onToken(failed);
        }
        return await answerWithResults(reading + failed);
      }

      /* ── Búsqueda antes de preguntar ── */

      if (
        shouldSearchFirst(text, {
          local,
          builtInSearch: useBuiltInSearch,
          hasImages: attached,
        })
      ) {
        onToken(searchFeedback());
        const searchResult = await deps.search(
          freshQuery(text),
          searchOptions,
        );
        const engine = deps.engine();
        if (engine !== turnEngine) {
          onToken(releasedFeedback());
          return searchFeedback() + releasedFeedback();
        }
        // La pregunta ya está en el historial (se guarda antes de esperar
        // nada): los resultados van con ella.
        const merged = withResultsInQuestion(
          deps.history.get(),
          text,
          searchResult,
        );
        if (merged) {
          deps.history.set(merged);
        } else {
          pushMessage({role: 'user', content: searchResult});
        }
        const failed = failedFeedback(searchResult);
        if (failed) {
          onToken(failed);
        }
        return await answerWithResults(searchFeedback() + failed);
      }

      const {result, notice} = await complete(interceptor);
      interceptor.flush();

      // `interrupted` sin consulta pendiente = el usuario pulsó detener.
      const stoppedByUser = result.interrupted && pendingQuery === null;

      // Solo prosa: [BUSCAR:…] nunca entra en el historial.
      pushMessage({role: 'assistant', content: interceptor.getHistoryText()});

      if (pendingQuery === null || stoppedByUser) {
        // Sin RAG la primera completion ES la respuesta que se está leyendo.
        // Si el usuario paró, el dato se marca parcial en vez de ocultarse.
        deps.onStats(
          toStats(result, origin, result.interrupted, stoppedByUser),
          result.contextTokens,
        );
        return notice + interceptor.getEmittedText();
      }

      // Con un documento, los resultados confundían al modelo chico (gemma
      // E2B mezcló otra empresa del mismo nombre): responde con el documento.
      if (filePaths.length > 0) {
        onToken(docNoSearchFeedback());
        pushMessage({role: 'user', content: docNoSearchMessage()});
        return await answerWithResults(
          notice + interceptor.getEmittedText() + docNoSearchFeedback(),
        );
      }

      /* ── Rama RAG ── */

      // El feedback visual lo emite quien llama, no el interceptor,
      // para que no aparezca en la completion de seguimiento.
      onToken(searchFeedback());
      const uiText = notice + interceptor.getEmittedText() + searchFeedback();

      const searchResult = await deps.search(
        pendingQuery,
        searchOptions,
      );

      // El modelo puede haberse liberado o cambiado durante la búsqueda:
      // borrar el cargado o elegir otro lo suelta de inmediato. Se sale con
      // lo ya escrito y sin meter los resultados en el historial, que se
      // quedarían sin respuesta; otro modelo no termina la frase de este.
      const engine = deps.engine();
      if (engine !== turnEngine) {
        onToken(releasedFeedback());
        // La métrica que queda es la de la primera completion, y está
        // incompleta: se marca parcial en vez de ocultarse.
        deps.onStats(toStats(result, origin, true), result.contextTokens);
        return uiText + releasedFeedback();
      }

      pushMessage({role: 'user', content: searchResult});
      const failed = failedFeedback(searchResult);
      if (failed) {
        onToken(failed);
      }
      return await answerWithResults(uiText + failed);
    } catch (err: any) {
      // Solo errores reales: la interrupción ya no pasa por aquí.
      // Una generación fallida no deja métrica válida que mostrar.
      deps.onStats(null);
      interceptor.flush();
      pushMessage({role: 'assistant', content: interceptor.getHistoryText()});
      throw err;
    } finally {
      if (memoryLog) {
        clearInterval(memoryLog);
      }
      busy = false;
      running = null;
      deps.onEnd(turnEngine, 'turn');
      if (turnEngine.prepare && deps.engine() === turnEngine) {
        // La plantilla puede escribir la respuesta en el historial distinto de
        // como se generó, y el turno siguiente la releía entera. Se lee ahora.
        turnEngine.prepare(requestAhead(turnEngine, texts));
      }
    }
  };

  const aside = async (request: ChatRequest): Promise<ChatResult> => {
    const engine = deps.engine();
    if (!engine) {
      throw new Error(tr('turno.no_hay_modelo_cargado'));
    }
    if (busy) {
      throw new Error(tr('turno.ya_hay_una_generacion_en'));
    }
    busy = true;
    deps.onStart(engine, 'aside');
    try {
      return await engine.complete(request, () => {});
    } finally {
      busy = false;
      deps.onEnd(engine, 'aside');
    }
  };

  return {
    run,
    aside,
    async stop() {
      const engine = running ?? deps.engine();
      if (engine && busy) {
        await engine.stop();
      }
    },
    async opened() {
      const engine = deps.engine();
      if (!engine?.prepare || busy) {
        return;
      }
      const texts = await textsOf(deps.history.get());
      if (!busy && deps.engine() === engine) {
        await engine.prepare(requestAhead(engine, texts), true);
      }
    },
    get busy() {
      return busy;
    },
    forceIdle() {
      busy = false;
      running = null;
    },
  };
}
