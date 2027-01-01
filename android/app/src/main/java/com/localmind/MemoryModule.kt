package com.localmind

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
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
 * [lastExit] dice por qué murió el proceso anterior. Android lo guarda desde
 * la versión 11, y es la única forma de saber, ya muerta la app, si la cerró
 * el sistema por falta de memoria: antes de morir no hay señal que avise.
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

    /**
     * El cierre más reciente de esta app según Android, o null si no hay
     * registro (Android 10 o anterior, o primera ejecución). Ese registro es
     * siempre el del proceso anterior: el actual sigue vivo.
     */
    @ReactMethod
    fun lastExit(promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            promise.resolve(null)
            return
        }
        try {
            val manager =
                reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val exit = manager
                .getHistoricalProcessExitReasons(reactApplicationContext.packageName, 0, 1)
                .firstOrNull()
            if (exit == null) {
                promise.resolve(null)
                return
            }
            val result = Arguments.createMap()
            result.putInt("reason", exit.reason)
            result.putInt("status", exit.status)
            result.putInt("importance", exit.importance)
            result.putDouble("timestamp", exit.timestamp.toDouble())
            promise.resolve(result)
        } catch (e: Exception) {
            promise.resolve(null)
        }
    }

    /** La temperatura de la batería en °C, o null. No pide permisos. */
    @ReactMethod
    fun temperature(promise: Promise) {
        try {
            val battery =
                reactApplicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val tenths = battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
            promise.resolve(if (tenths > 0) tenths / 10.0 else null)
        } catch (e: Exception) {
            promise.resolve(null)
        }
    }

    companion object {
        const val NAME: String = "LocalMindMemory"
    }
}
