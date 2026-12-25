package app.sonora.player

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log

/**
 * Der Wecker spielt auf einem Lautsprecher im Haus, geschickt vom Kern. Damit das klappt, holt Android das Handy
 * kurz vorher aus dem Tiefschlaf und hält es wach.
 */
object Alarm {
    /** So viel früher aufstehen: WLAN und Kern brauchen einen Moment. */
    private const val EARLY_MS = 60_000L

    private fun settings(context: Context) = context.getSharedPreferences("wecker", Context.MODE_PRIVATE)

    /** `null`: kein Wecker gestellt. */
    fun set(context: Context, at: Long?) {
        settings(context).edit().putLong("at", at ?: 0).apply()
        schedule(context)
    }

    fun schedule(context: Context) {
        val manager = context.getSystemService(AlarmManager::class.java)
        val fire = PendingIntent.getBroadcast(
            context, 0, Intent(context, AlarmReceiver::class.java).setAction(AlarmReceiver.FIRE), PendingIntent.FLAG_IMMUTABLE,
        )
        manager.cancel(fire)
        val at = settings(context).getLong("at", 0)
        if (at <= System.currentTimeMillis()) return
        val show = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        try {
            manager.setAlarmClock(AlarmManager.AlarmClockInfo(at - EARLY_MS, show), fire)
        } catch (e: SecurityException) {
            Log.w("Sonora", "Android erlaubt keine genauen Wecker", e)
        }
    }
}

/** Zeit zum Wecken. Nach Neustart oder Update vergisst Android Wecker, dann stellt er sie neu. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != FIRE) return Alarm.schedule(context)
        val service = Intent(context, AlarmService::class.java)
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(service) else context.startService(service)
    }

    companion object {
        const val FIRE = "app.sonora.player.WECKER"
    }
}

/** Hält Handy, WLAN und Kern wach, solange der Wecker spielt. */
class AlarmService : Service() {
    private lateinit var wake: PowerManager.WakeLock
    private lateinit var wifi: WifiManager.WifiLock
    private val main = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onCreate() {
        super.onCreate()
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.channel_alarm), NotificationManager.IMPORTANCE_LOW),
            )
            Notification.Builder(this, CHANNEL)
        } else {
            Notification.Builder(this)
        }
        startForeground(
            NOTIFICATION_ID,
            builder.setSmallIcon(R.drawable.ic_note).setContentTitle(getString(R.string.alarm_running))
                .setContentIntent(
                    PendingIntent.getActivity(
                        this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
                    ),
                )
                .build(),
        )
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonora:wecker")
        wake.acquire(AWAKE_MS)
        wifi = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "sonora:wecker")
        wifi.acquire()
        sonora.engine.start()
        main.postDelayed({ stopSelf() }, AWAKE_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        if (wake.isHeld) wake.release()
        wifi.release()
        super.onDestroy()
    }

    private companion object {
        const val CHANNEL = "wecker"
        const val NOTIFICATION_ID = 2
        const val AWAKE_MS = 60 * 60 * 1000L
    }
}
