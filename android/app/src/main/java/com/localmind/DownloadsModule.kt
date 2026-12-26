package com.localmind

import android.app.DownloadManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Environment
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Descargas de modelos con el gestor de descargas de Android: sigue con la
 * pantalla apagada o la app cerrada, retoma si se corta la red y muestra el
 * progreso en la notificación. Escribe en la carpeta externa de la app
 * (Android/data/com.localmind/files/Download); mover el archivo a la carpeta
 * de modelos es cosa del JS.
 */
class DownloadsModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx) {

    companion object {
        const val NAME = "LocalMindDownloads"
        private const val TAG = "LocalMindDownloads"
    }

    override fun getName() = NAME

    private val manager: DownloadManager
        get() = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /**
     * Empieza la descarga y devuelve su id. Un archivo previo con ese nombre se
     * borra. El token, si viene, va en la cabecera: el servidor al que redirige
     * Hugging Face lo ignora (comprobado), así que no hace falta quitarlo.
     */
    @ReactMethod
    fun enqueue(url: String, fileName: String, title: String, token: String?, promise: Promise) {
        try {
            val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            // Si el nombre ya existe, el gestor guardaría «nombre-1»: el JS no lo encontraría.
            if (dir != null) File(dir, fileName).delete()
            val request = DownloadManager.Request(Uri.parse(url))
                .setTitle(title)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, fileName)
                // Con datos móviles, la app ya preguntó antes de llegar aquí.
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
            if (!token.isNullOrEmpty()) request.addRequestHeader("Authorization", "Bearer $token")
            val id = manager.enqueue(request)
            Log.i(TAG, "descarga $id · $fileName")
            promise.resolve(id.toString())
        } catch (e: Exception) {
            Log.w(TAG, "no se pudo empezar: ${e.message}")
            promise.reject("E_DOWNLOAD", e.message ?: "no se pudo empezar la descarga")
        }
    }

    /** Estado de una descarga: status, bytes, total y el motivo si falló o está en pausa. */
    @ReactMethod
    fun query(id: String, promise: Promise) {
        try {
            val out = Arguments.createMap()
            manager.query(DownloadManager.Query().setFilterById(id.toLong())).use { c ->
                if (!c.moveToFirst()) {
                    out.putString("status", "missing")
                } else {
                    val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                    out.putString(
                        "status",
                        when (status) {
                            DownloadManager.STATUS_SUCCESSFUL -> "done"
                            DownloadManager.STATUS_FAILED -> "failed"
                            DownloadManager.STATUS_PAUSED -> "paused"
                            DownloadManager.STATUS_RUNNING -> "running"
                            else -> "pending"
                        },
                    )
                    out.putDouble(
                        "bytes",
                        c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)).toDouble(),
                    )
                    out.putDouble(
                        "total",
                        c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)).toDouble(),
                    )
                    out.putInt("reason", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)))
                }
            }
            promise.resolve(out)
        } catch (e: Exception) {
            promise.reject("E_DOWNLOAD", e.message ?: "no se pudo leer la descarga")
        }
    }

    /** Cancela la descarga y borra lo bajado. */
    @ReactMethod
    fun cancel(id: String, promise: Promise) {
        try {
            manager.remove(id.toLong())
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("E_DOWNLOAD", e.message ?: "no se pudo cancelar")
        }
    }

    /**
     * Código HTTP de pedir el archivo, sin seguir la redirección ni bajar nada:
     * 302 se puede bajar, 401 falta o sobra el token, 403 falta aceptar la licencia.
     */
    @ReactMethod
    fun probe(url: String, token: String?, promise: Promise) {
        Thread {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = "HEAD"
                    instanceFollowRedirects = false
                    connectTimeout = 15_000
                    readTimeout = 15_000
                    if (!token.isNullOrEmpty()) setRequestProperty("Authorization", "Bearer $token")
                }
                promise.resolve(conn.responseCode)
            } catch (e: Exception) {
                promise.reject("E_PROBE", e.message ?: "no se pudo conectar con hugging face")
            } finally {
                conn?.disconnect()
            }
        }.start()
    }

    /** Si la red de ahora se cobra por uso (datos móviles). */
    @ReactMethod
    fun isMetered(promise: Promise) {
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            promise.resolve(cm.isActiveNetworkMetered)
        } catch (e: Exception) {
            // Sin saberlo, se avisa igual: es lo prudente.
            promise.resolve(true)
        }
    }
}
