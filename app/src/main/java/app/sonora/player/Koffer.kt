package app.sonora.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import java.io.File

/**
 * Der Koffer lädt im Kern (src/engine/koffer). Android sagt ihm nur, wohin er darf und ob gerade
 * WLAN da ist, und hält das Handy wach, solange etwas lädt.
 */
object Koffer {
    /** Eigene Ordner der App: Dafür braucht es auch auf der SD-Karte keine Erlaubnis. */
    fun places(context: Context): List<Pair<String, File>> = name(
        context.getExternalFilesDirs(null).filter {
            it != null && Environment.getExternalStorageState(it) == Environment.MEDIA_MOUNTED
        },
    )

    /** Der erste Ordner liegt immer im Handy selbst. */
    fun name(folders: List<File>): List<Pair<String, File>> = folders.mapIndexed { index, folder ->
        when {
            index == 0 -> "Handyspeicher"
            folders.size == 2 -> "SD-Karte"
            else -> "SD-Karte $index"
        } to folder
    }

    fun observePlaces(context: Context, onChange: () -> Unit) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = onChange()
        }
        val filter = IntentFilter(Intent.ACTION_MEDIA_MOUNTED).apply {
            addAction(Intent.ACTION_MEDIA_UNMOUNTED)
            addDataScheme("file")
        }
        context.registerReceiver(receiver, filter)
    }

    /** Meldet auch gleich den jetzigen Stand. `true` heißt WLAN ohne Mengengrenze. */
    fun observeNetwork(context: Context, onChange: (Boolean) -> Unit) {
        val callback = object : ConnectivityManager.NetworkCallback() {
            private var last: Boolean? = null

            private fun tell(isFree: Boolean) {
                if (isFree != last) onChange(isFree)
                last = isFree
            }

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
                tell(capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))

            override fun onLost(network: Network) = tell(false)
        }
        context.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(callback)
    }
}

/** Hält Handy und WLAN wach, solange der Koffer lädt. */
class KofferService : Service() {
    private lateinit var wake: PowerManager.WakeLock
    private lateinit var wifi: WifiManager.WifiLock

    override fun onBind(intent: Intent): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onCreate() {
        super.onCreate()
        running = this
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.channel_koffer), NotificationManager.IMPORTANCE_LOW),
            )
        }
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonora:koffer").apply { setReferenceCounted(false) }
        wifi = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "sonora:koffer")
        wifi.acquire()
        startForeground(NOTIFICATION_ID, notification())
        refresh()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY

    /** Jeder fertige Titel verlängert. Hängt der Kern, darf das Handy irgendwann schlafen. */
    private fun refresh() {
        if (left == null) {
            stopSelf()
            return
        }
        wake.acquire(AWAKE_MS)
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
    }

    @Suppress("DEPRECATION")
    private fun notification(): Notification {
        val count = left ?: 0
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        return builder.setSmallIcon(R.drawable.ic_note).setOngoing(true).setOnlyAlertOnce(true)
            .setContentTitle(getString(R.string.koffer_loading))
            .setContentText(resources.getQuantityString(R.plurals.koffer_left, count, count))
            .setContentIntent(
                PendingIntent.getActivity(
                    this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
                ),
            )
            .build()
    }

    override fun onDestroy() {
        running = null
        if (wake.isHeld) wake.release()
        wifi.release()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "koffer"
        private const val NOTIFICATION_ID = 3
        private const val AWAKE_MS = 10 * 60 * 1000L
        private var running: KofferService? = null
        private var left: Int? = null

        val isLoading get() = left != null

        /** null = lädt nicht mehr. Auf dem Hauptthread. */
        fun update(context: Context, left: Int?) {
            this.left = left
            running?.let {
                it.refresh()
                return
            }
            if (left == null) return
            val service = Intent(context, KofferService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(service) else context.startService(service)
            } catch (e: IllegalStateException) {
                // Aus dem Hintergrund erlaubt Android das nicht immer. Dann lädt er, solange das Handy wach ist.
                Log.w("Sonora", "Koffer lädt ohne Benachrichtigung", e)
            }
        }
    }
}
