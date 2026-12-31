package com.localmind

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.util.concurrent.Executors

/**
 * Cuánto pesan, dentro de un .gguf, las tablas que llama.cpp lee por filas.
 *
 * Un modelo cargado con mmap ocupa en memoria lo que se toca. Las capas se
 * tocan enteras en cada token, pero una tabla de embeddings solo en las filas
 * de los tokens que aparecen. En los modelos «E» de Gemma 4 la tabla de
 * embeddings por capa (`per_layer_token_embd`) es un 30-40 % del archivo, y
 * contarla como ocupada hacía avisar que no cabían modelos que sí cabían.
 *
 * Se lee solo la cabecera (unos 16 MB en un vocabulario de 262k tokens), sin
 * cargar el modelo. El tamaño de cada tensor sale de la distancia entre los
 * offsets de sus datos, así no hace falta la tabla de tipos de ggml.
 *
 * Módulo legado sobre la nueva arquitectura, igual que [MemoryModule].
 */
class GgufModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = NAME

    private val worker = Executors.newSingleThreadExecutor()

    /**
     * Bytes de `per_layer_token_embd`, de `token_embd` y de `output` (0 si no
     * está: entonces la salida usa `token_embd` y esa tabla se lee entera).
     *
     * En un MoE, también los de los expertos enrutados (`_exps`) y cuántos de
     * esos toca un token. Los compartidos (`_shexp`) se usan siempre: no van.
     */
    @ReactMethod
    fun tensorBytes(path: String, promise: Promise) {
        worker.execute {
            try {
                val started = System.currentTimeMillis()
                val header = readHeader(File(path))
                val sizes = header.sizes
                val experts = sizes.filterKeys { "_exps." in it }.values.sum().toDouble()
                val result = Arguments.createMap()
                // Double: los long de varios GB no caben en un int de JS por el puente.
                result.putDouble("perLayerEmbd", sizes.filterKeys { it.startsWith("per_layer_token_embd") }.values.sum().toDouble())
                result.putDouble("tokenEmbd", (sizes["token_embd.weight"] ?: 0L).toDouble())
                result.putDouble("output", (sizes["output.weight"] ?: 0L).toDouble())
                result.putDouble("experts", experts)
                // Sin los conteos, todos: así el modelo cuenta entero, como si no fuera MoE.
                result.putDouble(
                    "expertsPerToken",
                    if (header.expertCount > 0 && header.expertUsedCount in 1..header.expertCount) {
                        experts * header.expertUsedCount / header.expertCount
                    } else {
                        experts
                    },
                )
                result.putInt("tensors", sizes.size)
                Log.i(TAG, "tensores ${sizes.size} ms=${System.currentTimeMillis() - started} ${File(path).name}")
                promise.resolve(result)
            } catch (t: Throwable) {
                promise.reject("E_GGUF", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    /** Lector little-endian sobre un flujo, con saltos. */
    private class Reader(private val input: InputStream) {
        var position = 0L
            private set

        private fun byte(): Int {
            val b = input.read()
            if (b < 0) throw EOFException()
            position += 1
            return b
        }

        fun u32(): Long {
            var v = 0L
            for (i in 0 until 4) v = v or (byte().toLong() shl (8 * i))
            return v
        }

        fun u64(): Long {
            var v = 0L
            for (i in 0 until 8) v = v or (byte().toLong() shl (8 * i))
            return v
        }

        fun skip(n: Long) {
            var left = n
            while (left > 0) {
                val s = input.skip(left)
                if (s <= 0) {
                    byte()
                    left -= 1
                } else {
                    left -= s
                    position += s
                }
            }
        }

        fun string(): String {
            val n = u64()
            require(n in 0..(1 shl 20)) { "cadena de $n bytes" }
            val bytes = ByteArray(n.toInt())
            var read = 0
            while (read < n) {
                val r = input.read(bytes, read, n.toInt() - read)
                if (r < 0) throw EOFException()
                read += r
            }
            position += n
            return String(bytes, Charsets.UTF_8)
        }
    }

    /** Bytes de un valor escalar de GGUF por su tipo; 0 si no es escalar. */
    private fun scalarSize(type: Long): Long = when (type) {
        0L, 1L, 7L -> 1 // u8, i8, bool
        2L, 3L -> 2 // u16, i16
        4L, 5L, 6L -> 4 // u32, i32, f32
        10L, 11L, 12L -> 8 // u64, i64, f64
        else -> 0
    }

    private fun skipValue(r: Reader, type: Long) {
        when (type) {
            8L -> r.skip(r.u64()) // string
            9L -> { // array
                val itemType = r.u32()
                val count = r.u64()
                if (itemType == 8L || itemType == 9L) {
                    for (i in 0 until count) skipValue(r, itemType)
                } else {
                    val size = scalarSize(itemType)
                    require(size > 0) { "tipo de arreglo $itemType" }
                    r.skip(size * count)
                }
            }
            else -> {
                val size = scalarSize(type)
                require(size > 0) { "tipo $type" }
                r.skip(size)
            }
        }
    }

    /** Los bytes de cada tensor por nombre, y los conteos de expertos (0 si no es MoE). */
    private class Header(
        val sizes: Map<String, Long>,
        val expertCount: Long,
        val expertUsedCount: Long,
    )

    private fun readHeader(file: File): Header {
        BufferedInputStream(FileInputStream(file), 1 shl 16).use { input ->
            val r = Reader(input)
            require(r.u32() == GGUF_MAGIC) { "no es un .gguf" }
            val version = r.u32()
            require(version >= 2) { "gguf v$version" }
            val tensorCount = r.u64()
            val kvCount = r.u64()
            var alignment = 32L
            var expertCount = 0L
            var expertUsedCount = 0L
            for (i in 0 until kvCount) {
                val key = r.string()
                val type = r.u32()
                if (key == "general.alignment" && type == 4L) {
                    alignment = r.u32()
                } else if (key.endsWith(".expert_count") && type == 4L) {
                    expertCount = r.u32()
                } else if (key.endsWith(".expert_used_count") && type == 4L) {
                    expertUsedCount = r.u32()
                } else {
                    skipValue(r, type)
                }
            }
            val names = ArrayList<String>(tensorCount.toInt())
            val offsets = ArrayList<Long>(tensorCount.toInt())
            for (i in 0 until tensorCount) {
                names.add(r.string())
                val dims = r.u32()
                r.skip(8 * dims) // dimensiones
                r.u32() // tipo
                offsets.add(r.u64())
            }
            val dataStart = (r.position + alignment - 1) / alignment * alignment
            val dataBytes = file.length() - dataStart
            val order = offsets.indices.sortedBy { offsets[it] }
            val sizes = HashMap<String, Long>(names.size)
            for ((k, i) in order.withIndex()) {
                val end = if (k + 1 < order.size) offsets[order[k + 1]] else dataBytes
                sizes[names[i]] = end - offsets[i]
            }
            return Header(sizes, expertCount, expertUsedCount)
        }
    }

    override fun invalidate() {
        worker.shutdown()
        super.invalidate()
    }

    companion object {
        const val NAME: String = "LocalMindGguf"
        private const val TAG = "LocalMindGguf"
        /** "GGUF" en little-endian. */
        private const val GGUF_MAGIC = 0x46554747L
    }
}
