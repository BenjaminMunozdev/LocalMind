package com.localmind

import android.app.Activity
import android.content.Intent
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Texto que llega del menú «Compartir» de otra app (ACTION_SEND, text/plain).
 *
 * Si la app estaba cerrada, el texto viene en el intent de arranque y JS lo
 * pide con [getInitialShare]. Si ya estaba abierta (`singleTask`), llega por
 * onNewIntent y se avisa con el evento [EVENT]. Cada intent se consume una
 * sola vez: al recrearse la actividad no vuelve a pegarse el mismo texto.
 *
 * Módulo legado sobre la nueva arquitectura, igual que [SystemBarsModule].
 */
class ShareModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), ActivityEventListener {

    init {
        reactContext.addActivityEventListener(this)
    }

    override fun getName(): String = NAME

    @ReactMethod
    fun getInitialShare(promise: Promise) {
        promise.resolve(reactApplicationContext.currentActivity?.intent?.let(::consume))
    }

    override fun onNewIntent(intent: Intent) {
        val text = consume(intent) ?: return
        reactApplicationContext.emitDeviceEvent(EVENT, text)
    }

    override fun onActivityResult(
        activity: Activity,
        requestCode: Int,
        resultCode: Int,
        data: Intent?,
    ) = Unit

    /** El texto del intent, con el asunto delante si lo trae; null si no es un compartir. */
    private fun consume(intent: Intent): String? {
        if (intent.action != Intent.ACTION_SEND || intent.type?.startsWith("text/") != true) {
            return null
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
        // Ya leído: que una recreación de la actividad no lo entregue otra vez.
        intent.action = Intent.ACTION_MAIN
        val joined = when {
            subject.isEmpty() || text.contains(subject) -> text
            text.isEmpty() -> subject
            else -> "$subject\n$text"
        }
        return joined.ifEmpty { null }
    }

    companion object {
        const val NAME = "LocalMindShare"
        const val EVENT = "LocalMindShare"
    }
}
