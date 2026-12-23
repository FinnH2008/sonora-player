package app.sonora.player

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore.Audio.Media
import android.util.Log
import java.util.concurrent.Executors

/** Liest die Musik aus Androids Medienindex (interner Speicher und SD-Karte). */
class MusicLibrary(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val listeners = mutableSetOf<() -> Unit>()
    private val waiting = mutableListOf<() -> Unit>()
    private var observing = false

    var loaded = false
        private set
    var tracks: List<Track> = emptyList()
        private set
    var albums: List<Album> = emptyList()
        private set
    var artists: List<Artist> = emptyList()
        private set

    private val refreshTask = Runnable { refresh() }
    private val observer = object : ContentObserver(main) {
        override fun onChange(selfChange: Boolean, uri: Uri?) {
            // Beim Kopieren vieler Dateien kommen Meldungen im Schwall.
            main.removeCallbacks(refreshTask)
            main.postDelayed(refreshTask, 1500)
        }
    }

    fun hasPermission() = context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    fun addListener(listener: () -> Unit) { listeners += listener }
    fun removeListener(listener: () -> Unit) { listeners -= listener }

    fun whenLoaded(action: () -> Unit) {
        if (loaded) action() else waiting += action
    }

    fun refresh() {
        if (!hasPermission()) return
        if (!observing) {
            observing = true
            context.contentResolver.registerContentObserver(Media.EXTERNAL_CONTENT_URI, true, observer)
        }
        worker.execute {
            val found = query() ?: return@execute
            val byAlbum = groupAlbums(found)
            val byArtist = groupArtists(found)
            main.post {
                tracks = found
                albums = byAlbum
                artists = byArtist
                loaded = true
                val actions = waiting.toList()
                waiting.clear()
                actions.forEach { it() }
                listeners.toList().forEach { it() }
            }
        }
    }

    private fun query(): List<Track>? {
        val columns = arrayOf(
            Media._ID, Media.TITLE, Media.ARTIST, Media.ALBUM, Media.ALBUM_ID, Media.DURATION, Media.TRACK,
        )
        return try {
            context.contentResolver.query(
                Media.EXTERNAL_CONTENT_URI, columns, "${Media.IS_MUSIC} != 0", null, null,
            )?.use { c ->
                buildList {
                    while (c.moveToNext()) {
                        add(
                            Track(
                                id = c.getLong(0),
                                title = c.getString(1).orEmpty(),
                                artist = c.getString(2).known(),
                                album = c.getString(3).known(),
                                albumId = c.getLong(4),
                                durationMs = c.getLong(5),
                                number = c.getInt(6),
                            ),
                        )
                    }
                }.sortedBy { it.title.lowercase() }
            }
        } catch (e: RuntimeException) {
            // Z. B. SD-Karte wird gerade ausgehängt oder Berechtigung entzogen.
            Log.w("Sonora", "Medienindex nicht lesbar", e)
            null
        }
    }

    private fun String?.known() = if (this == null || this == "<unknown>") "" else this

    companion object {
        val PERMISSION: String =
            if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO
            else Manifest.permission.READ_EXTERNAL_STORAGE
    }
}
