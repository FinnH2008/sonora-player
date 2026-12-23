package app.sonora.player

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.Executors

/** Playlists, Favoriten und Verlauf als eine JSON-Datei. Ein Abbruch beim Schreiben lässt den alten Stand stehen. */
class StateFile(context: Context) {
    private val file = AtomicFile(File(context.filesDir, "state.json"))
    private val writer = Executors.newSingleThreadExecutor()

    fun read(): String = try {
        // Erst ausstehende Schreibvorgänge abwarten.
        writer.submit<String> { file.readFully().toString(Charsets.UTF_8) }.get()
    } catch (e: java.util.concurrent.ExecutionException) {
        if (e.cause !is FileNotFoundException) Log.w("Sonora", "Gespeicherter Stand nicht lesbar", e)
        "{}"
    }

    fun write(json: String) {
        writer.execute {
            try {
                val out = file.startWrite()
                try {
                    out.write(json.toByteArray())
                    file.finishWrite(out)
                } catch (e: IOException) {
                    file.failWrite(out)
                    throw e
                }
            } catch (e: IOException) {
                Log.w("Sonora", "Speichern fehlgeschlagen", e)
            }
        }
    }
}
