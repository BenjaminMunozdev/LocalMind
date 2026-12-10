package com.localmind

import android.app.ActivityManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap

/**
 * Memoria libre del sistema, para decidir cómo cargar un modelo local.
 *
 * react-native-device-info da la RAM total y lo que usa el proceso, pero no lo
 * que el sistema puede dar ahora mismo, que es lo único que dice si un modelo
 * cabe. `availMem` es el MemAvailable del kernel: memoria libre más la caché
 * que se puede soltar sin tocar el swap.
 *
 * Módulo legado sobre la nueva arquitectura, igual que [KeepAliveModule].
 */
class MemoryModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = NAME

    private val handler = Handler(Looper.getMainLooper())
    private var ticker: Runnable? = null

    private fun snapshot(): WritableMap {
        val manager =
            reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo()
        manager.getMemoryInfo(info)
        val result = Arguments.createMap()
        // Double: los long de varios GB no caben en un int de JS por el puente.
        result.putDouble("availBytes", info.availMem.toDouble())
        result.putDouble("totalBytes", info.totalMem.toDouble())
        result.putDouble("thresholdBytes", info.threshold.toDouble())
        result.putBoolean("lowMemory", info.lowMemory)
        return result
    }

    @ReactMethod
    fun read(promise: Promise) {
        try {
            promise.resolve(snapshot())
        } catch (e: Exception) {
            promise.reject("E_MEMORY", e)
        }
    }

    /**
     * Manda una lectura a JS cada [intervalMs] como evento [TICK_EVENT].
     *
     * El reloj va aquí y no en JS porque React Native pausa los setInterval
     * con la app en segundo plano (JavaTimerManager deja de pedir frames en
     * onHostPause), que es justo cuando hace falta mirar. Los eventos, en
     * cambio, sí llegan: igual que los tokens de una generación.
     */
    @ReactMethod
    fun startTicks(intervalMs: Double) {
        stopTicks()
        val delay = intervalMs.toLong().coerceAtLeast(500L)
        val tick =
            object : Runnable {
                override fun run() {
                    if (ticker !== this) {
                        return
                    }
                    try {
                        reactApplicationContext.emitDeviceEvent(TICK_EVENT, snapshot())
                    } catch (e: Exception) {
                        Log.w(TAG, "lectura de memoria fallida", e)
                    }
                    handler.postDelayed(this, delay)
                }
            }
        ticker = tick
        Log.i(TAG, "[memoria] vigilancia activa cada $delay ms")
        handler.postDelayed(tick, delay)
    }

    @ReactMethod
    fun stopTicks() {
        val tick = ticker ?: return
        ticker = null
        handler.removeCallbacks(tick)
        Log.i(TAG, "[memoria] vigilancia parada")
    }

    override fun invalidate() {
        stopTicks()
        super.invalidate()
    }

    companion object {
        const val NAME: String = "LocalMindMemory"
        const val TICK_EVENT: String = "LocalMindMemoryTick"
        private const val TAG = "LocalMindMemory"
    }
}
