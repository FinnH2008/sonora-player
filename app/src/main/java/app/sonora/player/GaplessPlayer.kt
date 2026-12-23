package app.sonora.player

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.PowerManager
import android.util.Log
import java.io.IOException

/**
 * Zwei [MediaPlayer] im Wechsel: Der nächste Titel wird vorbereitet, während der aktuelle läuft,
 * und Android schaltet ohne Pause um. Alle Aufrufe auf dem Hauptthread.
 */
class GaplessPlayer(private val context: Context, private val events: Events) {
    interface Events {
        /** Der vorbereitete nächste Titel läuft jetzt. */
        fun onMovedToNext()
        /** Titel zu Ende, es war kein nächster vorbereitet. */
        fun onEnded()
        fun onFailed()
    }

    private var current: MediaPlayer? = null
    private var next: MediaPlayer? = null
    private var nextUri: Uri? = null
    private var nextAttached = false
    private var prepared = false
    private var playWhenReady = false
    private var pendingSeek = 0
    private var volume = 1f

    val isOpen get() = current != null
    val positionMs: Int get() = current?.takeIf { prepared }?.currentPosition ?: pendingSeek

    fun open(uri: Uri, startAtMs: Int, play: Boolean) {
        release()
        playWhenReady = play
        pendingSeek = startAtMs
        val player = create(uri) { it.fail() }
        if (player == null) {
            events.onFailed()
            return
        }
        current = player
        player.setOnPreparedListener {
            prepared = true
            if (pendingSeek > 0) it.seekTo(pendingSeek)
            if (playWhenReady) it.start()
            nextUri?.let(::prepareNext)
        }
        player.prepareAsync()
    }

    /** Legt fest, was nach dem aktuellen Titel kommt. null = nichts. */
    fun setNext(uri: Uri?) {
        nextUri = uri
        dropNext()
        if (prepared && uri != null) prepareNext(uri)
    }

    fun play() {
        playWhenReady = true
        if (prepared) current?.start()
    }

    fun pause() {
        playWhenReady = false
        if (prepared) current?.takeIf { it.isPlaying }?.pause()
    }

    fun seekTo(ms: Int) {
        pendingSeek = ms
        if (prepared) current?.seekTo(ms)
    }

    fun setVolume(value: Float) {
        volume = value
        current?.setVolume(value, value)
        next?.setVolume(value, value)
    }

    fun release() {
        dropNext()
        nextUri = null
        current?.release()
        current = null
        prepared = false
        pendingSeek = 0
    }

    private fun prepareNext(uri: Uri) {
        val active = current ?: return
        dropNext()
        // Fehler hier sind unkritisch: Der Titel wird dann regulär geöffnet und dort gemeldet.
        val player = create(uri) { if (next === it) dropNext() else it.fail() } ?: return
        player.audioSessionId = active.audioSessionId
        next = player
        player.setOnPreparedListener {
            if (next === it && current === active) {
                active.setNextMediaPlayer(it)
                nextAttached = true
            }
        }
        player.prepareAsync()
    }

    private fun dropNext() {
        val old = next ?: return
        if (nextAttached && prepared) current?.setNextMediaPlayer(null)
        nextAttached = false
        next = null
        old.release()
    }

    private fun create(uri: Uri, onError: (MediaPlayer) -> Unit): MediaPlayer? {
        val player = MediaPlayer()
        return try {
            player.setAudioAttributes(ATTRIBUTES)
            player.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
            player.setVolume(volume, volume)
            player.setDataSource(context, uri)
            player.setOnCompletionListener(::completed)
            player.setOnErrorListener { failed, what, extra ->
                Log.w("Sonora", "Wiedergabefehler $what/$extra bei $uri")
                onError(failed)
                true
            }
            player
        } catch (e: IOException) {
            unreadable(player, uri, e)
        } catch (e: RuntimeException) {
            unreadable(player, uri, e)
        }
    }

    private fun unreadable(player: MediaPlayer, uri: Uri, e: Exception): MediaPlayer? {
        Log.w("Sonora", "Datei nicht lesbar: $uri", e)
        player.release()
        return null
    }

    private fun MediaPlayer.fail() {
        if (this !== current) return
        this@GaplessPlayer.release()
        events.onFailed()
    }

    private fun completed(finished: MediaPlayer) {
        if (finished !== current) return
        val following = next
        if (following != null && nextAttached) {
            current = following
            next = null
            nextUri = null
            nextAttached = false
            pendingSeek = 0
            finished.release()
            // Android hat ihn schon gestartet; der Aufruf fängt nur Geräte ab, die das nicht zuverlässig tun.
            following.start()
            events.onMovedToNext()
        } else {
            events.onEnded()
        }
    }

    companion object {
        val ATTRIBUTES: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()
    }
}
