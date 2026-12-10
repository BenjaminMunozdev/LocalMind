package com.localmind

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Servicio en primer plano que mantiene vivo el proceso mientras hay un modelo
 * en memoria.
 *
 * Corre en el proceso de la app a propósito: mantener vivo el servicio es
 * mantener vivo el proceso de React Native, y con él el contexto nativo de
 * llama.cpp. Sin esto, salir de la app deja el proceso en la banda de cacheados
 * (oom_adj 900+), que es lo primero que mata el lmkd; con un modelo de varios
 * GB mapeado somos el candidato obvio.
 *
 * No es un seguro: sigue siendo posible que el sistema mate bajo presión real,
 * y dentro de una misma banda prefiere al proceso más grande, que somos
 * nosotros. Por eso el turno se guarda igualmente a trozos mientras se genera.
 *
 * El tipo es `specialUse`. `dataSync` habría sido lo más parecido en intención,
 * pero desde Android 15 está limitado a seis horas por cada veinticuatro y al
 * agotarlas el sistema llama a onTimeout y hay que parar. `specialUse` no tiene
 * tope de tiempo; su único coste es la revisión de Play, que aquí no aplica.
 */
class KeepAliveService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val text = intent?.getStringExtra(EXTRA_TEXT) ?: DEFAULT_TEXT
        ensureChannel(this)
        val notification = buildNotification(this, text)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        // Si el sistema nos mata igualmente, que no reviva un servicio suelto
        // sin app: al volver a abrirla se arranca de nuevo desde JS.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    /**
     * Se para dejando un aviso que el usuario puede descartar. Con
     * STOP_FOREGROUND_DETACH la notificación sobrevive al servicio; después
     * se reemplaza por una normal, sin "ongoing", con el texto del motivo.
     */
    private fun detach(text: String) {
        stopForeground(STOP_FOREGROUND_DETACH)
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, buildNotice(this, text))
        stopSelf()
    }

    companion object {
        const val EXTRA_TEXT: String = "text"

        private const val CHANNEL_ID = "localmind.alive"
        private const val CHANNEL_NAME = "Modelo en memoria"
        private const val NOTIFICATION_ID = 1
        private const val DEFAULT_TEXT = "modelo en memoria"

        /** Si el servicio está levantado. Solo para no notificar en vano. */
        @JvmStatic
        var running: Boolean = false
            private set

        private var instance: KeepAliveService? = null

        /** Para el servicio dejando [text] como aviso. Sin servicio, nada. */
        fun stopWithNotice(context: Context, text: String): Boolean {
            val service = instance ?: return false
            ensureChannel(context)
            service.detach(text)
            return true
        }

        private fun buildNotice(context: Context, text: String): Notification {
            val open =
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
            val pending =
                PendingIntent.getActivity(
                    context,
                    0,
                    open,
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            return Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("LocalMind")
                .setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setContentIntent(pending)
                .setAutoCancel(true)
                .build()
        }

        fun ensureChannel(context: Context) {
            val manager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (manager.getNotificationChannel(CHANNEL_ID) != null) {
                return
            }
            // Sin sonido ni insignia: es un indicador de estado, no un aviso.
            val channel =
                NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_LOW)
            channel.setShowBadge(false)
            channel.enableVibration(false)
            manager.createNotificationChannel(channel)
        }

        fun buildNotification(context: Context, text: String): Notification {
            val open =
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
            val pending =
                PendingIntent.getActivity(
                    context,
                    0,
                    open,
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )

            val builder =
                Notification.Builder(context, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle("LocalMind")
                    .setContentText(text)
                    .setContentIntent(pending)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setShowWhen(false)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Sin los diez segundos de gracia: o se ve desde el principio o
                // la notificación permanente miente sobre cuándo empezó.
                builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            }

            return builder.build()
        }

        /** Cambia el texto sin reiniciar el servicio. */
        fun update(context: Context, text: String) {
            if (!running) {
                return
            }
            ensureChannel(context)
            val manager =
                context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.notify(NOTIFICATION_ID, buildNotification(context, text))
        }
    }
}
