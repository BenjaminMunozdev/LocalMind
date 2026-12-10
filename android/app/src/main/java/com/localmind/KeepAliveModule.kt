package com.localmind

import android.content.Context
import android.content.Intent
import android.os.PowerManager
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Puente hacia [KeepAliveService] y hacia el wake lock de generación.
 *
 * Módulo escrito a mano en vez de traer una dependencia: los paquetes de npm
 * para servicios en primer plano son de la arquitectura vieja, arrastran
 * maquinaria de Headless JS que aquí no hace falta y ninguno está al día con
 * los tipos de servicio obligatorios desde Android 14. Esto son cuatro
 * llamadas.
 *
 * Es un módulo legado sobre la nueva arquitectura: RN 0.86 lo expone por la
 * capa de interoperabilidad (useTurboModuleInterop, activada por defecto con
 * la nueva arquitectura), así que `NativeModules.LocalMindKeepAlive` lo
 * encuentra sin codegen.
 */
class KeepAliveModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var wakeLock: PowerManager.WakeLock? = null

    override fun getName(): String = NAME

    @ReactMethod
    fun start(text: String) {
        val context = reactApplicationContext
        val intent =
            Intent(context, KeepAliveService::class.java).putExtra(KeepAliveService.EXTRA_TEXT, text)
        // Siempre se llama con la app delante (al cargar un modelo), así que no
        // choca con la restricción de arranque en segundo plano de Android 12.
        context.startForegroundService(intent)
    }

    @ReactMethod
    fun update(text: String) {
        KeepAliveService.update(reactApplicationContext, text)
    }

    /** Para el servicio y deja [text] como aviso descartable. */
    @ReactMethod
    fun stopWithNotice(text: String) {
        releaseCpu()
        if (!KeepAliveService.stopWithNotice(reactApplicationContext, text)) {
            val context = reactApplicationContext
            context.stopService(Intent(context, KeepAliveService::class.java))
        }
    }

    @ReactMethod
    fun stop() {
        releaseCpu()
        val context = reactApplicationContext
        context.stopService(Intent(context, KeepAliveService::class.java))
    }

    /**
     * Wake lock parcial mientras el modelo escribe.
     *
     * El servicio impide que nos maten, pero no que la CPU se suspenda al
     * apagarse la pantalla: sin esto, seguir generando en segundo plano se
     * arrastra o se para. La pantalla sigue apagándose; solo se sostiene la
     * CPU, y únicamente durante el turno.
     */
    @ReactMethod
    fun holdCpu() {
        if (wakeLock?.isHeld == true) {
            return
        }
        val power = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
        lock.setReferenceCounted(false)
        // Tope de seguridad: si un turno se cuelga y nadie suelta, lo suelta el
        // sistema. Un wake lock olvidado se come la batería sin decir nada.
        lock.acquire(WAKE_LOCK_TIMEOUT_MS)
        wakeLock = lock
    }

    @ReactMethod
    fun releaseCpu() {
        val lock = wakeLock ?: return
        wakeLock = null
        if (lock.isHeld) {
            lock.release()
        }
    }

    override fun invalidate() {
        releaseCpu()
        super.invalidate()
    }

    companion object {
        const val NAME: String = "LocalMindKeepAlive"

        private const val WAKE_LOCK_TAG = "LocalMind:generacion"
        private const val WAKE_LOCK_TIMEOUT_MS = 10L * 60L * 1000L
    }
}
