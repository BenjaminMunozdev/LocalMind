package com.localmind

import android.graphics.Color
import android.os.Build
import androidx.core.view.WindowCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * La barra de navegación de Android sigue al tema de la app.
 *
 * React Native trae StatusBar para la barra de arriba, pero nada para la de
 * abajo. Con targetSdk 35 o más la app va de borde a borde: la barra es
 * transparente y deja ver el fondo de la app, así que solo hace falta decirle
 * si sus iconos van oscuros (temas claros) o claros. En Android 14 o menos la
 * barra tiene fondo propio, y se pinta del color del tema.
 *
 * Módulo legado sobre la nueva arquitectura, igual que [MemoryModule].
 */
class SystemBarsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = NAME

    @ReactMethod
    fun setNavigationBar(background: String, lightIcons: Boolean) {
        val activity = reactApplicationContext.currentActivity ?: return
        activity.runOnUiThread {
            val window = activity.window
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                try {
                    @Suppress("DEPRECATION")
                    window.navigationBarColor = Color.parseColor(background)
                } catch (_: IllegalArgumentException) {
                    // Un color que no se entiende deja la barra como estaba.
                }
            }
            WindowCompat.getInsetsController(window, window.decorView)
                .isAppearanceLightNavigationBars = lightIcons
        }
    }

    companion object {
        const val NAME = "LocalMindSystemBars"
    }
}
