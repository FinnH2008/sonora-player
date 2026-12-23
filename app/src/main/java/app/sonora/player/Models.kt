package app.sonora.player

import java.util.Locale

data class Track(
    val id: Long,
    val title: String,
    /** Leer, wenn die Datei keinen Künstler nennt. */
    val artist: String,
    val album: String,
    val albumId: Long,
    val durationMs: Long,
    /** MediaStore-Format: CD * 1000 + Titelnummer. */
    val number: Int,
)

data class Album(
    val id: Long,
    val title: String,
    /** null = mehrere Künstler. */
    val artist: String?,
    val tracks: List<Track>,
)

data class Artist(val name: String, val tracks: List<Track>)

private val albumOrder = compareBy<Track>({ it.number }, { it.title.lowercase() })

fun groupAlbums(tracks: List<Track>): List<Album> =
    tracks.groupBy { it.albumId }
        .map { (id, list) ->
            Album(id, list.first().album, list.map { it.artist }.distinct().singleOrNull(), list.sortedWith(albumOrder))
        }
        .sortedBy { it.title.lowercase() }

fun groupArtists(tracks: List<Track>): List<Artist> =
    tracks.groupBy { it.artist.lowercase() }
        .values
        .map { list ->
            Artist(list.first().artist, list.sortedWith(compareBy<Track> { it.album.lowercase() }.then(albumOrder)))
        }
        .sortedBy { it.name.lowercase() }

fun formatTime(ms: Long): String {
    val seconds = ms.coerceAtLeast(0) / 1000
    val hours = seconds / 3600
    val minutes = seconds / 60 % 60
    return if (hours > 0) {
        String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, seconds % 60)
    } else {
        String.format(Locale.ROOT, "%d:%02d", minutes, seconds % 60)
    }
}
