package app.sonora.player

import android.content.Context

/** Merkt sich Warteschlange und Stelle im Titel über Neustarts hinweg. */
class PlaybackStore(context: Context) {
    private val prefs = context.getSharedPreferences("playback", Context.MODE_PRIVATE)

    fun saveQueue(queue: PlayQueue<Track>) {
        prefs.edit()
            .putString("items", queue.items.joinToString(",") { it.id.toString() })
            .putString("order", queue.order.joinToString(","))
            .putBoolean("shuffle", queue.shuffle)
            .putString("repeat", queue.repeat.name)
            .apply()
    }

    fun savePosition(queue: PlayQueue<Track>, positionMs: Int) {
        prefs.edit().putInt("cursor", queue.cursor).putInt("position", positionMs).apply()
    }

    /** Füllt [queue] und liefert die Stelle im Titel. Fehlen Dateien, beginnt die Schlange leer. */
    fun restore(queue: PlayQueue<Track>, library: List<Track>): Int {
        val byId = library.associateBy { it.id }
        val ids = numbers("items")
        val items = ids.mapNotNull { byId[it] }
        queue.restore(
            items = if (items.size == ids.size) items else emptyList(),
            order = numbers("order").map { it.toInt() },
            cursor = prefs.getInt("cursor", -1),
            shuffle = prefs.getBoolean("shuffle", false),
            repeat = RepeatMode.entries.find { it.name == prefs.getString("repeat", null) } ?: RepeatMode.OFF,
        )
        return if (queue.current == null) 0 else prefs.getInt("position", 0)
    }

    private fun numbers(key: String) =
        prefs.getString(key, "").orEmpty().split(',').mapNotNull { it.toLongOrNull() }
}
