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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import org.json.JSONObject

/** Was die Oberfläche gerade spielt (LocalMediaSession in src/web/boot.ts). */
data class NowPlaying(
    val title: String,
    val artist: String,
    val album: String,
    val cover: String,
    val playing: Boolean,
    val positionMs: Long,
    val durationMs: Long,
    val speed: Float,
) {
    companion object {
        /** null = nichts ausgewählt. */
        fun parse(json: String): NowPlaying? = JSONObject(json).takeIf { it.has("title") }?.run {
            NowPlaying(
                getString("title"), getString("artist"), getString("album"), getString("cover"), getBoolean("playing"),
                getLong("positionMs"), getLong("durationMs"), getDouble("speed").toFloat(),
            )
        }
    }
}

/**
 * Hält die App bei ausgeschaltetem Bildschirm am Leben und verbindet die Oberfläche mit Sperrbildschirm,
 * Benachrichtigung und Kopfhörertasten. Den Ton selbst erzeugt die WebView, sie kümmert sich auch um den Audiofokus.
 */
class PlaybackService : Service() {
    private lateinit var session: MediaSession
    private lateinit var wakeLock: PowerManager.WakeLock
    /** Radio und Lautsprecher brauchen das WLAN auch bei ausgeschaltetem Bildschirm. */
    private lateinit var wifiLock: WifiManager.WifiLock
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var now: NowPlaying? = null
    private var art: Bitmap? = null
    private var artFor: String? = null
    private var noisyRegistered = false
    private val stopIdle = Runnable { stopSelf() }

    /** Kopfhörer abgezogen oder Bluetooth getrennt: nicht über den Lautsprecher weiterspielen. */
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = send("pause")
    }

    override fun onCreate() {
        super.onCreate()
        running = this
        session = MediaSession(this, "Sonora").apply {
            setCallback(SessionCallback())
            setSessionActivity(openAppIntent())
        }
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonora:playback").apply { setReferenceCounted(false) }
        @Suppress("DEPRECATION")
        wifiLock = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "sonora:playback").apply { setReferenceCounted(false) }
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.channel_playback), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
            )
        }
    }

    override fun onBind(intent: Intent): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        intent?.action?.let(::send)
        pending?.let(::show)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = null
        main.removeCallbacks(stopIdle)
        setActive(false)
        session.release()
        worker.shutdown()
        super.onDestroy()
    }

    private fun send(action: String, seconds: Double? = null) {
        sonora.controls?.invoke(action, seconds)
    }

    private fun show(state: NowPlaying) {
        now = state
        session.isActive = true
        setActive(state.playing)
        main.removeCallbacks(stopIdle)
        if (!state.playing) {
            main.postDelayed(stopIdle, IDLE_LIMIT_MS)
            main.postDelayed(sonora.updater::installWhenIdle, UPDATE_AFTER_PAUSE_MS)
        }
        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP,
                )
                .setState(
                    if (state.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                    state.positionMs, if (state.playing) state.speed else 0f,
                )
                .build(),
        )
        loadArt(state.cover)
        publish(state)
    }

    private fun setActive(playing: Boolean) {
        if (playing) {
            wakeLock.acquire(WAKE_LIMIT_MS)
            wifiLock.acquire()
        } else {
            wakeLock.release()
            wifiLock.release()
        }
        if (playing == noisyRegistered) return
        noisyRegistered = playing
        if (playing) registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        else unregisterReceiver(noisyReceiver)
    }

    private fun loadArt(cover: String) {
        if (cover == artFor) return
        artFor = cover
        worker.execute {
            val bitmap = loadBitmap(cover)
            main.post {
                if (artFor == cover && running === this) {
                    art = bitmap
                    now?.let(::publish)
                }
            }
        }
    }

    /** Cover liefert der Kern, im Radio ist es das Logo des Senders. */
    private fun loadBitmap(cover: String): Bitmap? {
        val address = sonora.engine.address
        if (cover.isEmpty() || address == null) return null
        return try {
            val url = URL(URL(address.origin), cover)
            // Der Schlüssel zum Kern geht nur an den Kern.
            if (!url.toString().startsWith("${address.origin}/")) return null
            val connection = url.openConnection() as HttpURLConnection
            connection.connectTimeout = 5000
            connection.readTimeout = 30_000
            connection.setRequestProperty("X-Sonora-Session", address.token)
            val data = connection.inputStream.use { it.readBytes() }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
            val scale = maxOf(bounds.outWidth, bounds.outHeight) / ART_SIZE
            BitmapFactory.decodeByteArray(data, 0, data.size, BitmapFactory.Options().apply { inSampleSize = maxOf(1, scale) })
        } catch (e: IOException) {
            Log.w("Sonora", "Cover nicht geladen", e)
            null
        }
    }

    private fun publish(state: NowPlaying) {
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, state.durationMs)
                .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art)
                .build(),
        )
        try {
            // Auch in der Pause: Sonst räumt Android die App nach kurzer Zeit weg und „Play“ am Kopfhörer bliebe ohne Wirkung.
            startForeground(NOTIFICATION_ID, buildNotification(state))
        } catch (e: IllegalStateException) {
            // Android 12+ kann das aus dem Hintergrund ablehnen; die Musik läuft trotzdem an.
            Log.w("Sonora", "Vordergrunddienst abgelehnt", e)
        }
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(state: NowPlaying): Notification {
        val builder =
            if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        return builder
            .setSmallIcon(R.drawable.ic_note)
            .setContentTitle(state.title)
            .setContentText(state.artist)
            .setLargeIcon(art)
            .setContentIntent(openAppIntent())
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setShowWhen(false)
            .setOngoing(state.playing)
            .addAction(button(R.drawable.ic_previous, R.string.previous, "previoustrack"))
            .addAction(
                if (state.playing) button(R.drawable.ic_pause, R.string.pause, "pause")
                else button(R.drawable.ic_play, R.string.play, "play"),
            )
            .addAction(button(R.drawable.ic_next, R.string.next, "nexttrack"))
            .setStyle(
                Notification.MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2),
            )
            .build()
    }

    private fun button(icon: Int, label: Int, action: String): Notification.Action {
        val intent = Intent(this, PlaybackService::class.java).setAction(action)
        val pending = PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        return Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), pending).build()
    }

    private fun openAppIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE,
    )

    private inner class SessionCallback : MediaSession.Callback() {
        override fun onPlay() = send("play")
        override fun onPause() = send("pause")
        override fun onStop() = send("pause")
        override fun onSkipToNext() = send("nexttrack")
        override fun onSkipToPrevious() = send("previoustrack")
        override fun onSeekTo(pos: Long) = send("seekto", pos / 1000.0)
    }

    companion object {
        private const val CHANNEL = "playback"
        private const val NOTIFICATION_ID = 1
        private const val ART_SIZE = 320
        /** Sicherung gegen vergessene Sperren; jede Meldung der Oberfläche verlängert sie. */
        private const val WAKE_LIMIT_MS = 3 * 60 * 60 * 1000L

        /** So lange bleibt die Steuerung nach einer Pause erreichbar. */
        private const val IDLE_LIMIT_MS = 30 * 60 * 1000L

        /** Eine kurze Pause ist kein guter Moment für ein Update. */
        private const val UPDATE_AFTER_PAUSE_MS = 10 * 60 * 1000L

        private var running: PlaybackService? = null
        private var pending: NowPlaying? = null
        private var lastPlayed = -UPDATE_AFTER_PAUSE_MS

        /** Nimmt den Stand der Oberfläche entgegen. Der Dienst startet erst, wenn wirklich etwas spielt. */
        fun update(context: Context, state: NowPlaying?) {
            if (state?.playing == true || pending?.playing == true) lastPlayed = SystemClock.elapsedRealtime()
            pending = state
            val service = running
            when {
                state == null -> service?.stopSelf()
                service != null -> service.show(state)
                state.playing -> try {
                    context.startService(Intent(context, PlaybackService::class.java))
                } catch (e: IllegalStateException) {
                    Log.w("Sonora", "Dienststart abgelehnt", e)
                }
            }
        }

        /** Auch eine frische Pause zählt noch als Hören. */
        fun isPlaying() = running?.now?.playing == true || SystemClock.elapsedRealtime() - lastPlayed < UPDATE_AFTER_PAUSE_MS - 1000

        fun stop(context: Context) {
            pending = null
            context.stopService(Intent(context, PlaybackService::class.java))
        }
    }
}
