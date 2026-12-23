package app.sonora.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ModelsTest {
    private fun track(id: Long, artist: String, albumId: Long, number: Int) =
        Track(id, "Titel $id", artist, "Album $albumId", albumId, 1000, number)

    @Test fun `Alben sind nach CD und Titelnummer sortiert`() {
        val album = groupAlbums(listOf(track(1, "A", 1, 2001), track(2, "A", 1, 1002), track(3, "A", 1, 1001))).single()
        assertEquals(listOf(3L, 2L, 1L), album.tracks.map { it.id })
        assertEquals("A", album.artist)
    }

    @Test fun `Sampler haben keinen einzelnen Kuenstler`() {
        assertNull(groupAlbums(listOf(track(1, "A", 1, 1), track(2, "B", 1, 2))).single().artist)
    }

    @Test fun `Kuenstler werden unabhaengig von Grossschreibung zusammengefasst`() {
        assertEquals(1, groupArtists(listOf(track(1, "Band", 1, 1), track(2, "BAND", 2, 1))).size)
    }

    @Test fun `Zeiten werden lesbar formatiert`() {
        assertEquals("0:00", formatTime(-5))
        assertEquals("3:07", formatTime(187_900))
        assertEquals("1:02:03", formatTime(3_723_000))
    }
}
