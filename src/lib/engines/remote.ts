/**
 * Motor remoto: un modelo servido por una API compatible con la de OpenAI.
 *
 * El mismo contrato que el motor local, así que el turno no distingue quién
 * le responde. No carga nada, no retiene memoria y no sostiene el proceso:
 * mientras un remoto está activo, la maquinaria de llama.rn no existe.
 */

import type {ChatEngine, ChatRequest, ChatResult} from '../chat/types';
import {streamChat, type ClientOptions, type ProviderConfig, type StreamCall} from '../openai/client';
import {ProviderError} from '../openai/errors';
import {displayModelId, resolveProviderConfig} from '../providers';
import {loadFallbacks, loadProvider} from '../storage';
import {tr} from '../i18n';

export interface RemoteEngine extends ChatEngine {
  readonly kind: 'remote';
  readonly providerId: string;
  readonly model: string;
}

export interface RemoteEngineOptions {
  providerId: string;
  model: string;
  /**
   * Configuración del proveedor, clave incluida. Se pide en cada completion
   * y no se guarda: la clave pasa por memoria lo justo para firmar la
   * petición.
   */
  resolveConfig: () => Promise<ProviderConfig>;
  clientOptions?: ClientOptions;
}

/** Resultado vacío de un turno cortado antes de llegar a pedir nada. */
function interruptedBeforeStart(): ChatResult {
  return {
    content: '',
    reasoning: '',
    toolCalls: [],
    interrupted: true,
    stopReason: 'eos',
    contextTokens: 0,
    timing: {tokensPerSecond: 0, msPerToken: 0, promptMs: 0, tokensPredicted: 0},
  };
}

/**
 * `stream_options.include_usage` es lo que trae la cuenta de tokens, y casi
 * todos lo aceptan. Un servidor que lo rechace responde 400 nombrándolo: se
 * reintenta una vez sin él y no se vuelve a pedir en este motor.
 */
function rejectsUsageOption(err: unknown): boolean {
  return (
    err instanceof ProviderError &&
    err.kind === 'badRequest' &&
    /stream_options|include_usage/i.test(err.message)
  );
}

export function createRemoteEngine(options: RemoteEngineOptions): RemoteEngine {
  let current: StreamCall | null = null;
  let inFlight: Promise<void> | null = null;
  /** Detener llegó mientras se leía la clave, antes de abrir la conexión. */
  let stopRequested = false;
  let includeUsage = true;

  const run = async (
    request: ChatRequest,
    onDelta: Parameters<ChatEngine['complete']>[1],
  ): Promise<ChatResult> => {
    stopRequested = false;
    const config = await options.resolveConfig();
    for (let attempt = 0; ; attempt++) {
      if (stopRequested) {
        return interruptedBeforeStart();
      }
      current = streamChat(config, options.model, request, onDelta, {
        ...options.clientOptions,
        includeUsage,
      });
      try {
        return await current.result;
      } catch (err) {
        if (attempt === 0 && includeUsage && rejectsUsageOption(err)) {
          includeUsage = false;
          continue;
        }
        throw err;
      } finally {
        current = null;
      }
    }
  };

  return {
    kind: 'remote',
    providerId: options.providerId,
    model: options.model,

    complete(request, onDelta) {
      const turn = run(request, onDelta);
      const settled = turn.then(
        () => {},
        () => {},
      );
      inFlight = settled;
      settled.then(() => {
        if (inFlight === settled) {
          inFlight = null;
        }
      });
      return turn;
    },

    async stop() {
      stopRequested = true;
      current?.abort();
    },

    whenIdle: () => inFlight ?? Promise.resolve(),

    // No hay nada que soltar más allá de la conexión en curso.
    async release() {
      stopRequested = true;
      current?.abort();
    },
  };
}

/** El motor de un modelo remoto. La clave se pide en cada completion. */
export function remoteEngineFor(providerId: string, model: string): ChatEngine {
  return createRemoteEngine({
    providerId,
    model,
    resolveConfig: () => resolveProviderConfig(providerId),
  });
}

/** "groq · llama-3.3-70b", para el aviso de un cambio de proveedor. */
export function remoteLabel(engine: ChatEngine): string {
  if (engine.kind !== 'remote') {
    return tr('comun.el_modelo');
  }
  const {providerId, model} = engine as RemoteEngine;
  return `${loadProvider(providerId)?.name ?? tr('comun.el_proveedor')} · ${displayModelId(model)}`;
}

/**
 * Los motores de respaldo para un turno de `current`, en el orden de la
 * cadena, sin repetirlo y sin los de un proveedor que ya no existe.
 */
export function fallbackEnginesFor(current: ChatEngine | null): ChatEngine[] {
  const now = current?.kind === 'remote' ? (current as RemoteEngine) : null;
  return loadFallbacks()
    .filter(f => !(now && f.providerId === now.providerId && f.modelId === now.model))
    .filter(f => loadProvider(f.providerId) !== null)
    .map(f => remoteEngineFor(f.providerId, f.modelId));
}
