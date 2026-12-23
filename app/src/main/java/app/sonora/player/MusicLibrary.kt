package app.sonora.player

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore.Audio.Genres
import android.provider.MediaStore.Audio.Media
import android.util.JsonWriter
import android.util.Log
import java.io.StringWriter

class Song(val id: Long, val albumId: Long, val path: String, val mime: String)

/** Liest Androids Medienindex (interner Speicher und SD-Karte) für die Oberfläche als JSON. */
class MusicLibrary(private val context: Context) {
    @Volatile private var songs: Map<Long, Song> = emptyMap()
    private val main = Handler(Looper.getMainLooper())

    fun hasPermission() = context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    fun song(id: Long): Song? = songs[id]

    /** Meldet Änderungen gebündelt: Beim Kopieren vieler Dateien kommen sie im Schwall. */
    fun observe(onChange: () -> Unit): () -> Unit {
        val notify = Runnable { onChange() }
        val observer = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                main.removeCallbacks(notify)
                main.postDelayed(notify, 2000)
            }
        }
        context.contentResolver.registerContentObserver(Media.EXTERNAL_CONTENT_URI, true, observer)
        return {
            context.contentResolver.unregisterContentObserver(observer)
            main.removeCallbacks(notify)
        }
    }

    /** Felder wie NativeTrack in web/src/library.ts. null = gerade nicht lesbar. Nicht auf dem Hauptthread. */
    fun readJson(): String? = try {
        // Spalten, die es erst später offiziell gibt, kennt der Medienindex meist trotzdem schon.
        val rich = BASE + arrayOf("album_artist") + if (Build.VERSION.SDK_INT >= 30) arrayOf("genre") else emptyArray()
        val cursor = try { query(rich) } catch (_: RuntimeException) { query(BASE) }
        cursor?.use(::toJson)
    } catch (e: RuntimeException) {
        // Z. B. SD-Karte wird gerade ausgehängt oder die Berechtigung wurde entzogen.
        Log.w("Sonora", "Medienindex nicht lesbar", e)
        null
    }

    private fun query(columns: Array<String>) =
        context.contentResolver.query(Media.EXTERNAL_CONTENT_URI, columns, "${Media.IS_MUSIC} != 0", null, null)

    private fun toJson(c: Cursor): String {
        val found = HashMap<Long, Song>()
        val genres = if (Build.VERSION.SDK_INT >= 30) emptyMap() else legacyGenres()
        val out = StringWriter()
        val json = JsonWriter(out)
        fun text(column: String): String {
            val index = c.getColumnIndex(column)
            val value = if (index < 0) null else c.getString(index)
            return if (value == null || value == "<unknown>") "" else value
        }
        fun number(column: String) = c.getLong(c.getColumnIndexOrThrow(column))
        json.beginArray()
        while (c.moveToNext()) {
            val song = Song(number(Media._ID), number(Media.ALBUM_ID), text(Media.DATA), text(Media.MIME_TYPE))
            found[song.id] = song
            json.beginObject()
                .name("id").value(song.id)
                .name("title").value(text(Media.TITLE))
                .name("artist").value(text(Media.ARTIST))
                .name("albumArtist").value(text("album_artist"))
                .name("album").value(text(Media.ALBUM))
                // Als Text: Ab Android 10 sind die Nummern größer, als JavaScript genau rechnen kann.
                .name("albumId").value(song.albumId.toString())
                .name("durationMs").value(number(Media.DURATION))
                .name("number").value(number(Media.TRACK))
                .name("year").value(number(Media.YEAR))
                .name("path").value(song.path)
                .name("size").value(number(Media.SIZE))
                .name("mime").value(song.mime)
                .name("addedSec").value(number(Media.DATE_ADDED))
                .name("modifiedSec").value(number(Media.DATE_MODIFIED))
                .name("genre").value(genres[song.id] ?: text("genre"))
                .endObject()
        }
        json.endArray()
        songs = found
        return out.toString()
    }

    /** Vor Android 11 stehen Genres in eigenen Tabellen. */
    private fun legacyGenres(): Map<Long, String> {
        val result = HashMap<Long, String>()
        val resolver = context.contentResolver
        try {
            resolver.query(Genres.EXTERNAL_CONTENT_URI, arrayOf(Genres._ID, Genres.NAME), null, null, null)?.use { genres ->
                while (genres.moveToNext()) {
                    val name = genres.getString(1) ?: continue
                    val members = Genres.Members.getContentUri("external", genres.getLong(0))
                    resolver.query(members, arrayOf(Genres.Members.AUDIO_ID), null, null, null)?.use {
                        while (it.moveToNext()) result[it.getLong(0)] = name
                    }
                }
            }
        } catch (e: RuntimeException) {
            Log.w("Sonora", "Genres nicht lesbar", e)
        }
        return result
    }

    companion object {
        val PERMISSION: String =
            if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO
            else Manifest.permission.READ_EXTERNAL_STORAGE

        @Suppress("DEPRECATION")
        private val BASE = arrayOf(
            Media._ID, Media.TITLE, Media.ARTIST, Media.ALBUM, Media.ALBUM_ID, Media.DURATION, Media.TRACK, Media.YEAR,
            Media.DATA, Media.SIZE, Media.MIME_TYPE, Media.DATE_ADDED, Media.DATE_MODIFIED,
        )

        fun uri(id: Long): Uri = ContentUris.withAppendedId(Media.EXTERNAL_CONTENT_URI, id)
    }
}
