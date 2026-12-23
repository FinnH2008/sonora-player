package app.sonora.player

import kotlin.random.Random

enum class RepeatMode { OFF, ALL, ONE }

/** Warteschlange ohne Android-Bezug. [order] ist die Abspielreihenfolge als Indizes in [items]. */
class PlayQueue<T>(private val random: Random = Random.Default) {
    var items: List<T> = emptyList()
        private set
    var order: List<Int> = emptyList()
        private set
    var cursor: Int = -1
        private set
    var shuffle: Boolean = false
        private set
    var repeat: RepeatMode = RepeatMode.OFF

    val current: T? get() = order.getOrNull(cursor)?.let { items[it] }

    fun replace(newItems: List<T>, startIndex: Int) {
        items = newItems.toList()
        if (items.isEmpty()) {
            order = emptyList()
            cursor = -1
            return
        }
        arrange(startIndex.coerceIn(items.indices))
    }

    fun changeShuffle(enabled: Boolean) {
        if (shuffle == enabled) return
        shuffle = enabled
        order.getOrNull(cursor)?.let { arrange(it) }
    }

    /** Stellt einen gespeicherten Stand her. Passt er nicht zusammen, bleibt die Schlange leer. */
    fun restore(items: List<T>, order: List<Int>, cursor: Int, shuffle: Boolean, repeat: RepeatMode) {
        this.shuffle = shuffle
        this.repeat = repeat
        val valid = items.isNotEmpty() && cursor in order.indices && order.sorted() == items.indices.toList()
        this.items = if (valid) items else emptyList()
        this.order = if (valid) order else emptyList()
        this.cursor = if (valid) cursor else -1
    }

    /** [auto] = Titel lief von selbst aus. Nur dann gilt „Titel wiederholen“. */
    fun peekNext(auto: Boolean): T? = nextCursor(auto)?.let { items[order[it]] }

    fun advance(auto: Boolean): T? {
        cursor = nextCursor(auto) ?: return null
        return current
    }

    fun back(): T? {
        if (cursor > 0) cursor-- else if (repeat != RepeatMode.OFF) cursor = order.lastIndex
        return current
    }

    private fun nextCursor(auto: Boolean): Int? = when {
        order.isEmpty() -> null
        auto && repeat == RepeatMode.ONE -> cursor
        cursor < order.lastIndex -> cursor + 1
        repeat != RepeatMode.OFF -> 0
        else -> null
    }

    private fun arrange(index: Int) {
        if (shuffle) {
            order = listOf(index) + items.indices.filter { it != index }.shuffled(random)
            cursor = 0
        } else {
            order = items.indices.toList()
            cursor = index
        }
    }
}
