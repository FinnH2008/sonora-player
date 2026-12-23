package app.sonora.player

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlayQueueTest {
    private fun queue(start: Int = 0) = PlayQueue<String>(Random(1)).apply { replace(listOf("a", "b", "c", "d"), start) }

    @Test fun `ohne Wiederholung endet die Schlange nach dem letzten Titel`() {
        val q = queue(2)
        assertEquals("d", q.advance(auto = true))
        assertNull(q.advance(auto = true))
        assertEquals("d", q.current)
    }

    @Test fun `alles wiederholen springt an den Anfang`() {
        val q = queue(3).apply { repeat = RepeatMode.ALL }
        assertEquals("a", q.advance(auto = true))
        assertEquals("d", q.back())
    }

    @Test fun `Titel wiederholen gilt nur beim automatischen Weiterlaufen`() {
        val q = queue(1).apply { repeat = RepeatMode.ONE }
        assertEquals("b", q.advance(auto = true))
        assertEquals("c", q.advance(auto = false))
    }

    @Test fun `Zufall behaelt den aktuellen Titel und spielt jeden genau einmal`() {
        val q = queue(2)
        q.changeShuffle(true)
        assertEquals("c", q.current)
        val played = generateSequence(q.current) { q.advance(auto = true) }.toList()
        assertEquals(listOf("a", "b", "c", "d"), played.sorted())
        val last = q.current
        q.changeShuffle(false)
        assertEquals(last, q.current)
        assertEquals(listOf(0, 1, 2, 3), q.order)
    }

    @Test fun `unpassender gespeicherter Stand ergibt eine leere Schlange`() {
        val q = PlayQueue<String>()
        q.restore(listOf("a", "b"), listOf(0, 0), 0, shuffle = true, repeat = RepeatMode.ALL)
        assertNull(q.current)
        q.restore(listOf("a", "b"), listOf(1, 0), 0, shuffle = true, repeat = RepeatMode.ALL)
        assertEquals("b", q.current)
    }

    @Test fun `leere Schlange macht nichts`() {
        val q = PlayQueue<String>()
        assertNull(q.back())
        assertNull(q.advance(auto = false))
        q.replace(emptyList(), 0)
        assertNull(q.current)
    }
}
