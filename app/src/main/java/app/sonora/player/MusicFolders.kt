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
import java.io.File

/** Fragt Androids Medienindex, in welchen Ordnern Musik liegt. Gelesen wird sie dann vom Kern selbst. */
class MusicFolders(private val context: Context) {
    private val main = Handler(Looper.getMainLooper())

    fun hasPermission() = context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    /** Meldet Änderungen gebündelt: Beim Kopieren vieler Dateien kommen sie im Schwall. */
    fun observe(onChange: () -> Unit) {
        val notify = Runnable { onChange() }
        val observer = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                main.removeCallbacks(notify)
                main.postDelayed(notify, 3000)
            }
        }
        context.contentResolver.registerContentObserver(Media.EXTERNAL_CONTENT_URI, true, observer)
    }

    /** Nicht auf dem Hauptthread. */
    @Suppress("DEPRECATION")
    fun find(): Set<String> = try {
        context.contentResolver.query(
            Media.EXTERNAL_CONTENT_URI, arrayOf(Media.DATA), "${Media.IS_MUSIC} != 0", null, null,
        )?.use { cursor ->
            generateSequence { if (cursor.moveToNext()) cursor.getString(0).orEmpty() else null }
                .filterNot(::isPrivate).mapNotNull(::topFolder).toSortedSet()
        }.orEmpty()
    } catch (e: RuntimeException) {
        // Z. B. SD-Karte wird gerade ausgehängt oder die Berechtigung wurde entzogen.
        Log.w("Sonora", "Medienindex nicht lesbar", e)
        emptySet()
    }

    companion object {
        val PERMISSION = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO
        else Manifest.permission.READ_EXTERNAL_STORAGE

        private val VOLUME = Regex("^/storage/(?:emulated/\\d+|[^/]+)")

        /** Ordner von Apps, auch der eigene Koffer: Den kennt der Kern schon. */
        fun isPrivate(path: String) = path.isEmpty() || "/Android/data/" in path

        /** Der oberste Ordner auf Speicher oder SD-Karte, etwa /storage/emulated/0/Music. */
        fun topFolder(path: String): String? {
            val volume = VOLUME.find(path)?.value ?: return File(path).parent
            val folder = path.removePrefix("$volume/").substringBefore('/', "")
            return if (folder.isEmpty()) volume else "$volume/$folder"
        }
    }
}
