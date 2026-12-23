package app.sonora.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.provider.MediaStore
import android.util.Log

class PlaybackService : Service(), GaplessPlayer.Events {
    inner class LocalBinder : Binder() {
        val service get() = this@PlaybackService
    }

    private val binder = LocalBinder()
    private val listeners = mutableSetOf<() -> Unit>()
    private val queue = PlayQueue<Track>()
    private lateinit var player: GaplessPlayer
    private lateinit var store: PlaybackStore
    private lateinit var focus: AudioFocus
    private lateinit var session: MediaSession

    /** Stelle, an der ein noch nicht geöffneter Titel beginnen soll (nach Neustart oder am Ende). */
    private var resumeAtMs = 0
    private var resumeAfterFocusLoss = false
    private var failures = 0
    private var noisyRegistered = false
    private var destroyed = false
    private var art: Pair<Long, Bitmap?>? = null

    var isPlaying = false
        private set
    val current: Track? get() = queue.current
    val shuffle get() = queue.shuffle
    val repeat get() = queue.repeat
    val positionMs: Int get() = if (player.isOpen) player.positionMs else resumeAtMs

    /** Kopfhörer abgezogen oder Bluetooth getrennt: nicht über den Lautsprecher weiterspielen. */
    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = pause()
    }

    override fun onCreate() {
        super.onCreate()
        player = GaplessPlayer(this, this)
        store = PlaybackStore(this)
        focus = AudioFocus(this, ::onFocusChange)
        session = MediaSession(this, "Sonora").apply {
            setCallback(SessionCallback())
            setSessionActivity(openPlayerIntent())
        }
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.channel_playback), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
            )
        }
        sonora.library.whenLoaded {
            if (!destroyed) {
                resumeAtMs = store.restore(queue, sonora.library.tracks)
                changed()
            }
        }
    }

    override fun onBind(intent: Intent): IBinder = binder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        sonora.library.whenLoaded {
            if (!destroyed) {
                when (action) {
                    ACTION_TOGGLE -> toggle()
                    ACTION_NEXT -> next()
                    ACTION_PREVIOUS -> previous()
                }
            }
        }
        return START_NOT_STICKY
    }

    /** App aus der Übersicht gewischt: Laufende Musik bleibt an, sonst beenden. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!isPlaying) stopSelf()
    }

    override fun onDestroy() {
        destroyed = true
        if (current != null) store.savePosition(queue, positionMs)
        isPlaying = false
        setNoisyReceiver(false)
        focus.abandon()
        player.release()
        session.release()
        getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
        super.onDestroy()
    }

    fun addListener(listener: () -> Unit) { listeners += listener }
    fun removeListener(listener: () -> Unit) { listeners -= listener }

    fun playAll(tracks: List<Track>, startIndex: Int) {
        if (tracks.isEmpty()) return
        queue.replace(tracks, startIndex)
        store.saveQueue(queue)
        failures = 0
        openCurrent(0, play = true)
    }

    fun shuffleAll(tracks: List<Track>) {
        if (tracks.isEmpty()) return
        queue.changeShuffle(true)
        playAll(tracks, tracks.indices.random())
    }

    fun toggle() = if (isPlaying) pause() else play()

    fun play() {
        if (isPlaying || current == null) return
        failures = 0
        if (!player.isOpen) {
            openCurrent(resumeAtMs, play = true)
        } else if (startPlaying()) {
            player.play()
            changed()
        }
    }

    fun pause() {
        resumeAfterFocusLoss = false
        focus.abandon()
        halt()
    }

    fun next() {
        if (queue.advance(auto = false) != null) openCurrent(0, isPlaying)
    }

    /** Wie bei CD-Spielern: erst zum Titelanfang, beim zweiten Druck zum vorigen Titel. */
    fun previous() {
        if (current == null) return
        if (positionMs > 3000) seekTo(0) else {
            queue.back()
            openCurrent(0, isPlaying)
        }
    }

    fun seekTo(ms: Int) {
        if (player.isOpen) player.seekTo(ms) else resumeAtMs = ms
        store.savePosition(queue, ms)
        publishState(ms)
        listeners.toList().forEach { it() }
    }

    fun toggleShuffle() {
        queue.changeShuffle(!queue.shuffle)
        orderChanged()
    }

    fun cycleRepeat() {
        queue.repeat = RepeatMode.entries[(queue.repeat.ordinal + 1) % RepeatMode.entries.size]
        orderChanged()
    }

    private fun orderChanged() {
        store.saveQueue(queue)
        store.savePosition(queue, positionMs)
        if (player.isOpen) player.setNext(queue.peekNext(auto = true)?.uri())
        changed()
    }

    private fun openCurrent(atMs: Int, play: Boolean) {
        val track = current ?: return
        resumeAtMs = atMs
        store.savePosition(queue, atMs)
        if (!play || (!isPlaying && !startPlaying())) {
            // Pausiert: erst beim Abspielen öffnen, das spart Strom und Speicher.
            player.release()
            changed()
            return
        }
        player.open(track.uri(), atMs, play = true)
        if (player.isOpen) {
            player.setNext(queue.peekNext(auto = true)?.uri())
            changed()
        }
    }

    private fun startPlaying(): Boolean {
        if (!focus.request()) return false
        player.setVolume(1f)
        isPlaying = true
        resumeAfterFocusLoss = false
        setNoisyReceiver(true)
        session.isActive = true
        return true
    }

    private fun halt() {
        if (!isPlaying) return
        isPlaying = false
        player.pause()
        setNoisyReceiver(false)
        store.savePosition(queue, positionMs)
        changed()
    }

    override fun onMovedToNext() {
        failures = 0
        queue.advance(auto = true)
        store.savePosition(queue, 0)
        player.setNext(queue.peekNext(auto = true)?.uri())
        changed()
    }

    override fun onEnded() {
        if (queue.advance(auto = true) != null) {
            openCurrent(0, play = true)
        } else {
            player.release()
            resumeAtMs = 0
            pause()
        }
    }

    /** Kaputte Dateien überspringen, aber nicht endlos im Kreis. */
    override fun onFailed() {
        failures++
        if (failures < MAX_FAILURES && failures < queue.items.size && queue.advance(auto = false) != null) {
            openCurrent(0, play = true)
        } else {
            resumeAtMs = 0
            pause()
        }
    }

    private fun onFocusChange(change: Int) {
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                player.setVolume(1f)
                if (resumeAfterFocusLoss) play()
            }
            AudioManager.AUDIOFOCUS_LOSS -> pause()
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                val wasPlaying = isPlaying
                halt()
                resumeAfterFocusLoss = resumeAfterFocusLoss || wasPlaying
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> player.setVolume(0.25f)
        }
    }

    private fun setNoisyReceiver(enabled: Boolean) {
        if (enabled == noisyRegistered) return
        noisyRegistered = enabled
        if (enabled) registerReceiver(noisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
        else unregisterReceiver(noisyReceiver)
    }

    private fun changed() {
        publishState(positionMs)
        val track = current
        if (track != null) {
            if (art?.first != track.albumId) {
                art = track.albumId to null
                sonora.covers.load(track.albumId, ART_SIZE) { bitmap ->
                    if (bitmap != null && !destroyed && current?.albumId == track.albumId) {
                        art = track.albumId to bitmap
                        publishTrack()
                    }
                }
            }
            publishTrack()
        }
        listeners.toList().forEach { it() }
    }

    private fun publishTrack() {
        val track = current ?: return
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, track.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artistName(track.artist))
                .putString(MediaMetadata.METADATA_KEY_ALBUM, track.album)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, track.durationMs)
                .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art?.second)
                .build(),
        )
        updateNotification(track)
    }

    private fun publishState(position: Int) {
        val state = if (isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP,
                )
                .setState(state, position.toLong(), if (isPlaying) 1f else 0f)
                .build(),
        )
    }

    private fun updateNotification(track: Track) {
        // Ohne Wiedergabe in dieser Sitzung gibt es auch keine Benachrichtigung.
        if (!isPlaying && !session.isActive) return
        val notification = buildNotification(track)
        if (isPlaying) {
            try {
                startService(Intent(this, PlaybackService::class.java))
                startForeground(NOTIFICATION_ID, notification)
            } catch (e: IllegalStateException) {
                // Android 12+ kann den Start aus dem Hintergrund ablehnen; die Musik läuft trotzdem an.
                Log.w("Sonora", "Vordergrunddienst abgelehnt", e)
            }
        } else {
            leaveForeground()
            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
        }
    }

    @Suppress("DEPRECATION")
    private fun leaveForeground() {
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH) else stopForeground(false)
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(track: Track): Notification {
        val builder =
            if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        return builder
            .setSmallIcon(R.drawable.ic_note)
            .setContentTitle(track.title)
            .setContentText(artistName(track.artist))
            .setLargeIcon(art?.second)
            .setContentIntent(openPlayerIntent())
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setShowWhen(false)
            .setOngoing(isPlaying)
            .addAction(action(R.drawable.ic_previous, R.string.previous, ACTION_PREVIOUS))
            .addAction(
                if (isPlaying) action(R.drawable.ic_pause, R.string.pause, ACTION_TOGGLE)
                else action(R.drawable.ic_play, R.string.play, ACTION_TOGGLE),
            )
            .addAction(action(R.drawable.ic_next, R.string.next, ACTION_NEXT))
            .setStyle(
                Notification.MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2),
            )
            .build()
    }

    private fun action(icon: Int, label: Int, name: String): Notification.Action {
        val intent = Intent(this, PlaybackService::class.java).setAction(name)
        val pending = PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        return Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), pending).build()
    }

    private fun openPlayerIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, NowPlayingActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE,
    )

    private fun Track.uri() = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)

    private inner class SessionCallback : MediaSession.Callback() {
        override fun onPlay() = play()
        override fun onPause() = pause()
        override fun onStop() = pause()
        override fun onSkipToNext() = next()
        override fun onSkipToPrevious() = previous()
        override fun onSeekTo(pos: Long) = seekTo(pos.toInt())
    }

    companion object {
        private const val CHANNEL = "playback"
        private const val NOTIFICATION_ID = 1
        private const val ART_SIZE = 320
        private const val MAX_FAILURES = 10
        private const val ACTION_TOGGLE = "app.sonora.player.TOGGLE"
        private const val ACTION_NEXT = "app.sonora.player.NEXT"
        private const val ACTION_PREVIOUS = "app.sonora.player.PREVIOUS"
    }
}

fun Context.artistName(artist: String?): String = when {
    artist == null -> getString(R.string.various_artists)
    artist.isEmpty() -> getString(R.string.unknown_artist)
    else -> artist
}
