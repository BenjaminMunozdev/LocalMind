package com.localmind

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Log
import android.webkit.WebView
import android.webkit.WebViewClient
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Una respuesta a PDF con el «imprimir» de Android: la página (HTML armado
 * en JS) se carga en un WebView fuera de pantalla y se abre el diálogo de
 * impresión, donde el usuario elige «Guardar como PDF» o una impresora.
 * Android arma el PDF: títulos, tablas y tildes salen como en un navegador.
 */
class PrintModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    // El WebView tiene que seguir vivo mientras dura el trabajo de impresión.
    private var webView: WebView? = null

    override fun getName(): String = NAME

    @ReactMethod
    fun printHtml(html: String, jobName: String, promise: Promise) {
        val activity = reactApplicationContext.currentActivity
            ?: return promise.reject("E_PRINT", "no hay pantalla abierta")
        activity.runOnUiThread {
            try {
                val view = WebView(activity)
                view.settings.javaScriptEnabled = false
                var opened = false
                view.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(page: WebView, url: String?) {
                        if (opened) return
                        opened = true
                        try {
                            val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                            manager.print(
                                jobName,
                                page.createPrintDocumentAdapter(jobName),
                                PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build(),
                            )
                            Log.i(TAG, "impresión abierta · $jobName · ${html.length} car.")
                            promise.resolve(true)
                        } catch (e: Exception) {
                            Log.w(TAG, "no se pudo abrir la impresión: ${e.message}")
                            promise.reject("E_PRINT", e.message ?: "no se pudo abrir la impresión", e)
                        }
                    }
                }
                webView = view
                view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
            } catch (e: Exception) {
                Log.w(TAG, "no se pudo preparar la página: ${e.message}")
                promise.reject("E_PRINT", e.message ?: "no se pudo preparar la página", e)
            }
        }
    }

    companion object {
        const val NAME = "LocalMindPrint"
        private const val TAG = "LocalMindPrint"
    }
}
