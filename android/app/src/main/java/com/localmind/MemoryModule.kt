package com.localmind

import android.app.ActivityManager
import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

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

    @ReactMethod
    fun read(promise: Promise) {
        try {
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
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("E_MEMORY", e)
        }
    }

    companion object {
        const val NAME: String = "LocalMindMemory"
    }
}
