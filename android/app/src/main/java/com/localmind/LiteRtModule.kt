@file:OptIn(ExperimentalApi::class)

package com.localmind

import android.os.SystemClock
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.ExperimentalApi
import com.google.ai.edge.litertlm.ExperimentalFlags
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import com.google.ai.edge.litertlm.ModelInfo
import com.google.ai.edge.litertlm.SamplerConfig
import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Segundo motor local: un .litertlm a través de LiteRT-LM.
 *
 * Mismo papel que llama.rn para los .gguf: carga, genera en streaming, para y
 * suelta. El contrato de chat (historial, ventana, búsqueda) vive en JS; aquí
 * solo hay un motor y una conversación, y nunca más de uno en memoria.
 *
 * Hilos:
 * - `worker` hace todo lo que toca el motor: cargar, crear la conversación,
 *   enviar y cerrar. Un solo hilo, así que dos llamadas nunca se pisan.
 * - Los tokens llegan por el hilo nativo de LiteRT-LM y salen como eventos.
 * - `finisher` lee las métricas al terminar. No puede ser el hilo del callback:
 *   el motor aún tiene su mutex tomado ahí (lo explica Google AI Edge Gallery),
 *   y tampoco el worker, que puede estar esperando a que termine el turno.
 *
 * Herramientas: ConversationConfig acepta `tools` y el modo agéntico las
 * pasará por `reset`. Hoy no se mandan.
 *
 * Módulo legado sobre la nueva arquitectura, igual que [KeepAliveModule].
 */
class LiteRtModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val worker = Executors.newSingleThreadExecutor { Thread(it, "LocalMindLiteRt") }
    private val finisher = Executors.newSingleThreadExecutor { Thread(it, "LocalMindLiteRtMetrics") }

    /** Toma quien lee métricas y quien cierra: nunca a la vez sobre lo nativo. */
    private val nativeLock = Any()

    @Volatile private var engine: Engine? = null
    /**
     * Número de la carga vigente. Este módulo guarda un solo motor; con el
     * número, el release de una carga ya reemplazada no cierra la nueva (el
     * 2026-12-10 pasó: el release de E4B quedó en cola tras la carga de E2B
     * y la cerró). Solo desde el worker.
     */
    private var engineId = 0
    @Volatile private var conversation: Conversation? = null

    /** Turno en vuelo; se resuelve una sola vez, gane quien gane. */
    private val turn = AtomicReference<Turn?>(null)

    private class Turn(val promise: Promise, val startedAt: Long) {
        val settled = AtomicBoolean(false)
        /** Baja cuando el motor ya no va a llamar más al callback. */
        val ended = CountDownLatch(1)
        @Volatile var firstAt = 0L
        @Volatile var chunks = 0
    }

    override fun getName(): String = NAME

    // NativeEventEmitter los exige aunque no hagan nada.
    @ReactMethod fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {}
    @ReactMethod fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) {}

    /**
     * Carga el modelo. Primero en GPU si se pide; si la GPU falla se cierra lo
     * que haya quedado a medias y se carga en CPU, y el motivo vuelve a JS para
     * anunciarlo. Un fallo en CPU sí es un error.
     */
    @ReactMethod
    fun load(path: String, options: ReadableMap, promise: Promise) {
        worker.execute {
            try {
                closeAll()
                val loadStart = SystemClock.elapsedRealtime()
                val maxNumTokens =
                    if (options.hasKey("maxNumTokens")) options.getInt("maxNumTokens") else null
                val preferGpu = options.hasKey("preferGpu") && options.getBoolean("preferGpu")
                // Visión solo si el archivo trae el codificador de imágenes:
                // pedirla a un modelo de solo texto hace fallar la carga.
                val wantVision = options.hasKey("vision") && options.getBoolean("vision") &&
                    supportsVision(path)
                var visionError: String? = null
                // Kernels compilados de la GPU. En caché: se pueden regenerar,
                // y no ensucian la carpeta de modelos.
                val cacheDir = File(reactApplicationContext.cacheDir, "litertlm")
                    .apply { mkdirs() }
                    .absolutePath

                var gpuError: String? = null
                var loaded: Engine? = null
                var backend = "cpu"
                var vision = wantVision
                // Si la visión hace fallar la carga, el modelo sirve igual
                // para texto: se reintenta sin ella con el mismo backend.
                val openWithVision = { gpu: Boolean ->
                    try {
                        open(path, gpu, maxNumTokens, cacheDir, vision)
                    } catch (t: Throwable) {
                        if (!vision) throw t
                        visionError = t.message ?: t.javaClass.simpleName
                        vision = false
                        open(path, gpu, maxNumTokens, cacheDir, false)
                    }
                }
                if (preferGpu) {
                    try {
                        loaded = openWithVision(true)
                        backend = "gpu"
                    } catch (t: Throwable) {
                        // También UnsatisfiedLinkError: sin libOpenCL.so no hay GPU.
                        gpuError = t.message ?: t.javaClass.simpleName
                        vision = wantVision
                        visionError = null
                    }
                }
                if (loaded == null) {
                    loaded = try {
                        openWithVision(false)
                    } catch (t: Throwable) {
                        // Si antes falló la GPU, los dos motivos: el de la CPU
                        // solo ("no está en el modelo") no explica nada.
                        val cpuError = t.message ?: t.javaClass.simpleName
                        throw RuntimeException(
                            if (gpuError != null) "GPU: $gpuError · CPU: $cpuError" else cpuError,
                            t,
                        )
                    }
                }
                engine = loaded
                engineId += 1
                Log.i(
                    TAG,
                    "load backend=$backend maxNumTokens=$maxNumTokens vision=$vision " +
                        "ms=${SystemClock.elapsedRealtime() - loadStart}" +
                        (gpuError?.let { " gpuError=$it" } ?: "") +
                        (visionError?.let { " visionError=$it" } ?: ""),
                )

                val result = Arguments.createMap()
                result.putString("backend", backend)
                result.putInt("engineId", engineId)
                if (gpuError != null) result.putString("gpuError", gpuError)
                result.putBoolean("vision", vision)
                visionError?.let { result.putString("visionError", it) }
                if (maxNumTokens != null) result.putInt("maxNumTokens", maxNumTokens)
                promise.resolve(result)
            } catch (t: Throwable) {
                promise.reject("E_LITERT_LOAD", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    /** Si el .litertlm trae codificador de imágenes. Ante la duda, no. */
    private fun supportsVision(path: String): Boolean =
        runCatching { ModelInfo.from(path).use { it.inputModalities().vision } }.getOrDefault(false)

    private fun open(
        path: String,
        gpu: Boolean,
        maxNumTokens: Int?,
        cacheDir: String,
        vision: Boolean,
    ): Engine {
        val backend: Backend = if (gpu) Backend.GPU() else Backend.CPU()
        // Sin esto getBenchmarkInfo falla ("Benchmark is not enabled") y las
        // métricas serían las nuestras, que cuentan entregas del callback y no
        // tokens. La bandera se lee al crear el motor.
        ExperimentalFlags.enableBenchmark = true
        val created = Engine(
            EngineConfig(
                modelPath = path,
                backend = backend,
                maxNumTokens = maxNumTokens,
                cacheDir = cacheDir,
                // El codificador de imágenes va donde va el modelo: en CPU,
                // para no sumar memoria de GPU a un modelo que no cabía en ella.
                visionBackend = if (!vision) null else if (gpu) Backend.GPU() else Backend.CPU(),
            ),
        )
        try {
            created.initialize()
            return created
        } catch (t: Throwable) {
            runCatching { created.close() }
            throw t
        }
    }

    /**
     * Conversación nueva con el historial dado. JS la pide cuando lo que el
     * motor tiene en su caché ya no es un prefijo de lo que se va a mandar:
     * ventana deslizante, conversación abierta del historial, otro system
     * prompt u otra temperatura.
     */
    @ReactMethod
    fun reset(options: ReadableMap, promise: Promise) {
        worker.execute {
            try {
                val current = engine ?: throw IllegalStateException("no hay modelo cargado")
                synchronized(nativeLock) {
                    conversation?.let { runCatching { it.close() } }
                    conversation = null
                }
                val system = options.getString("systemPrompt").orEmpty()
                val history = mutableListOf<Message>()
                options.getArray("history")?.let { items ->
                    for (i in 0 until items.size()) {
                        val item = items.getMap(i) ?: continue
                        val text = item.getString("content").orEmpty()
                        when (item.getString("role")) {
                            "user" -> history.add(Message.user(userContents(text, item.getArray("images"))))
                            "assistant" -> history.add(Message.model(text))
                            "tool" -> history.add(Message.tool(Contents.of(text)))
                        }
                    }
                }
                val sampler = SamplerConfig(
                    options.getInt("topK"),
                    options.getDouble("topP"),
                    options.getDouble("temperature"),
                    0,
                )
                conversation = current.createConversation(
                    ConversationConfig(
                        systemInstruction = if (system.isEmpty()) null else Contents.of(system),
                        initialMessages = history,
                        samplerConfig = sampler,
                    ),
                )
                promise.resolve(null)
            } catch (t: Throwable) {
                promise.reject("E_LITERT_RESET", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    /** Las imágenes primero y después el texto, como las espera Gemma. */
    private fun userContents(text: String, images: ReadableArray?): Contents {
        if (images == null || images.size() == 0) return Contents.of(text)
        val parts = mutableListOf<Content>()
        for (i in 0 until images.size()) {
            images.getString(i)?.let { parts.add(Content.ImageFile(it)) }
        }
        parts.add(Content.Text(text))
        return Contents.of(parts)
    }

    /**
     * Manda un mensaje del usuario. El texto sale por eventos [EVENT_DELTA];
     * la promesa se resuelve al terminar, también si se detuvo.
     */
    @ReactMethod
    fun send(text: String, options: ReadableMap, promise: Promise) {
        worker.execute {
            val conv = conversation
            if (conv == null) {
                promise.reject("E_LITERT_SEND", "no hay conversación")
                return@execute
            }
            val t = Turn(promise, SystemClock.elapsedRealtime())
            if (!turn.compareAndSet(null, t)) {
                promise.reject("E_LITERT_BUSY", "ya hay una generación en curso")
                return@execute
            }
            val enableThinking = options.hasKey("enableThinking") && options.getBoolean("enableThinking")
            try {
                conv.sendMessageAsync(
                    userContents(text, if (options.hasKey("images")) options.getArray("images") else null),
                    object : MessageCallback {
                        override fun onMessage(message: Message) {
                            if (t.firstAt == 0L) t.firstAt = SystemClock.elapsedRealtime()
                            t.chunks += 1
                            val delta = Arguments.createMap()
                            val content = message.contents.contents
                                .filterIsInstance<Content.Text>()
                                .joinToString("") { it.text }
                            delta.putString("content", content)
                            message.channels[THOUGHT_CHANNEL]?.let { delta.putString("thought", it) }
                            emit(EVENT_DELTA, delta)
                        }

                        override fun onDone() {
                            t.ended.countDown()
                            finisher.execute { finish(t, conv, interrupted = false) }
                        }

                        override fun onError(throwable: Throwable) {
                            t.ended.countDown()
                            if (throwable is CancellationException) {
                                finisher.execute { finish(t, conv, interrupted = true) }
                            } else {
                                settle(t) {
                                    it.reject(
                                        "E_LITERT_GENERATE",
                                        throwable.message ?: throwable.javaClass.simpleName,
                                        throwable,
                                    )
                                }
                            }
                        }
                    },
                    mapOf("enable_thinking" to enableThinking),
                )
            } catch (e: Throwable) {
                t.ended.countDown()
                settle(t) {
                    it.reject("E_LITERT_SEND", e.message ?: e.javaClass.simpleName, e)
                }
            }
        }
    }

    /**
     * Métricas del turno. Las del motor si las da; si no, las medidas aquí
     * (una entrega del callback cuenta como un token, que es lo que suele ser).
     */
    private fun finish(t: Turn, conv: Conversation, interrupted: Boolean) {
        val result = Arguments.createMap()
        val endedAt = SystemClock.elapsedRealtime()
        result.putBoolean("interrupted", interrupted)
        result.putInt("chunks", t.chunks)
        result.putDouble("ttftMs", if (t.firstAt > 0) (t.firstAt - t.startedAt).toDouble() else 0.0)
        result.putDouble(
            "decodeMs",
            if (t.firstAt > 0) (endedAt - t.firstAt).toDouble() else 0.0,
        )
        synchronized(nativeLock) {
            if (conv === conversation) {
                runCatching { conv.getBenchmarkInfo() }
                    .onFailure { Log.i(TAG, "sin métricas del motor: ${it.message}") }
                    .getOrNull()?.let { info ->
                    if (info.lastDecodeTokenCount > 0) {
                        result.putInt("decodeTokens", info.lastDecodeTokenCount)
                        result.putDouble("decodeTokensPerSecond", info.lastDecodeTokensPerSecond)
                    }
                    if (info.lastPrefillTokenCount > 0) {
                        result.putInt("prefillTokens", info.lastPrefillTokenCount)
                        result.putDouble("prefillTokensPerSecond", info.lastPrefillTokensPerSecond)
                    }
                }
                runCatching { conv.getTokenCount() }
                    .onFailure { Log.i(TAG, "sin cuenta de tokens: ${it.message}") }
                    .getOrNull()
                    ?.takeIf { it >= 0 }
                    ?.let { result.putInt("contextTokens", it) }
            }
        }
        Log.i(TAG, "turn " + result.toHashMap().entries.joinToString(" ") { "${it.key}=${it.value}" })
        settle(t) { it.resolve(result) }
    }

    private fun settle(t: Turn, action: (Promise) -> Unit) {
        if (t.settled.compareAndSet(false, true)) {
            turn.compareAndSet(t, null)
            action(t.promise)
        }
    }

    /** Pide que el turno en curso termine; `send` resuelve con interrupted. */
    @ReactMethod
    fun stop(promise: Promise) {
        try {
            conversation?.cancelProcess()
        } catch (_: Throwable) {
            // No había nada en marcha.
        }
        promise.resolve(null)
    }

    /**
     * Suelta conversación y motor: la memoria vuelve al sistema. Con un
     * número de carga (>= 0), solo si esa carga sigue siendo la vigente.
     */
    @ReactMethod
    fun release(id: Double, promise: Promise) {
        worker.execute {
            val wanted = id.toInt()
            if (wanted >= 0 && wanted != engineId) {
                Log.i(TAG, "release omitido: la carga $wanted ya la reemplazó la $engineId")
            } else {
                closeAll()
            }
            promise.resolve(null)
        }
    }

    /** Solo desde el worker. */
    private fun closeAll() {
        val pending = turn.get()
        if (pending != null) {
            runCatching { conversation?.cancelProcess() }
            // Cerrar con el decode dentro del motor es una carrera.
            pending.ended.await(CANCEL_WAIT_MS, TimeUnit.MILLISECONDS)
            settle(pending) {
                val result = Arguments.createMap()
                result.putBoolean("interrupted", true)
                result.putInt("chunks", pending.chunks)
                it.resolve(result)
            }
        }
        synchronized(nativeLock) {
            conversation?.let { runCatching { it.close() } }
            conversation = null
            engine?.let { runCatching { it.close() } }
            engine = null
        }
    }

    private fun emit(event: String, payload: WritableMap) {
        reactApplicationContext.emitDeviceEvent(event, payload)
    }

    override fun invalidate() {
        worker.execute { closeAll() }
        worker.shutdown()
        finisher.shutdown()
        super.invalidate()
    }

    companion object {
        const val NAME: String = "LocalMindLiteRt"
        private const val TAG: String = "LocalMindLiteRt"
        const val EVENT_DELTA: String = "LocalMindLiteRtDelta"
        private const val THOUGHT_CHANNEL = "thought"
        private const val CANCEL_WAIT_MS = 5000L
    }
}
