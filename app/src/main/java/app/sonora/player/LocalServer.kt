package app.sonora.player

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream

/**
 * Beantwortet alle Anfragen der Oberfläche an [ORIGIN] direkt in der App. Es gibt keinen Netzwerk-Port,
 * andere Apps kommen hier nicht heran. Läuft auf Hintergrund-Threads der WebView.
 */
class LocalServer(
    private val context: Context,
    private val library: MusicLibrary,
    private val covers: Covers,
    private val state: StateFile,
) {
    fun respond(uri: Uri, headers: Map<String, String>): WebResourceResponse? {
        if (uri.scheme != "https" || uri.host != HOST) return null
        val path = uri.path.orEmpty()
        return try {
            when {
                path == "/local/library.json" -> library.readJson()?.let(::json) ?: notFound()
                path == "/local/state.json" -> json(state.read())
                path.startsWith("/local/lyrics/") -> lyrics(path.substringAfterLast('/'))
                path.startsWith("/api/v1/cover/") -> cover(path.substringAfterLast('/'), uri.getQueryParameter("size"))
                path.startsWith("/api/stream/") -> audio(path.substringAfterLast('/'), headers)
                path.startsWith("/api/") || path.startsWith("/local/") -> notFound()
                else -> asset(if (path == "/") "/index.html" else path)
            }
        } catch (_: IOException) {
            notFound()
        } catch (_: SecurityException) {
            notFound()
        }
    }

    private fun asset(path: String): WebResourceResponse {
        val type = TYPES[path.substringAfterLast('.')] ?: "application/octet-stream"
        // Dateinamen in /assets enthalten eine Prüfsumme und ändern sich mit dem Inhalt.
        val cache = if (path.startsWith("/assets/")) "max-age=31536000, immutable" else "no-cache"
        return reply(200, type, context.assets.open("www$path"), mapOf("Cache-Control" to cache))
    }

    private fun cover(id: String, size: String?): WebResourceResponse {
        val number = id.substringAfter('-').toLongOrNull()
        val albumId = if (id.startsWith("alb-")) number else number?.let(library::song)?.albumId
        val bytes = albumId?.let { covers.jpeg(it, size?.toIntOrNull()?.coerceIn(64, 1024) ?: 1024) } ?: return notFound()
        return reply(200, "image/jpeg", ByteArrayInputStream(bytes), mapOf("Cache-Control" to "max-age=3600"))
    }

    /** Songtext aus einer gleichnamigen .lrc-Datei. Neuere Android-Versionen erlauben das nur teilweise. */
    private fun lyrics(id: String): WebResourceResponse {
        val path = id.substringAfter('-').toLongOrNull()?.let(library::song)?.path ?: return notFound()
        val file = File(path.substringBeforeLast('.') + ".lrc")
        if (file.length() !in 1..512_000) return notFound()
        return reply(200, "text/plain", ByteArrayInputStream(file.readBytes()))
    }

    private fun audio(id: String, headers: Map<String, String>): WebResourceResponse {
        val songId = id.substringAfter('-').toLongOrNull() ?: return notFound()
        val descriptor = context.contentResolver.openAssetFileDescriptor(MusicLibrary.uri(songId), "r") ?: return notFound()
        val total = descriptor.length
        val input = descriptor.createInputStream()
        val type = mime(library.song(songId))
        val range = headers.entries.find { it.key.equals("Range", ignoreCase = true) }?.value
        val span = range?.let { parseRange(it, total) }
        if (span == null) {
            return reply(200, type, input, mapOf("Accept-Ranges" to "bytes", "Content-Length" to "$total"))
        }
        input.channel.position(descriptor.startOffset + span.first)
        return reply(
            206, type, RangeStream(input, span, total),
            mapOf(
                "Accept-Ranges" to "bytes",
                "Content-Range" to "bytes ${span.first}-${span.last}/$total",
                "Content-Length" to "${span.last - span.first + 1}",
            ),
        )
    }

    private fun mime(song: Song?) = when (val known = AUDIO_TYPES[song?.path?.substringAfterLast('.')?.lowercase()]) {
        null -> song?.mime?.ifEmpty { null } ?: "audio/mpeg"
        else -> known
    }

    private fun json(text: String) = reply(200, "application/json", ByteArrayInputStream(text.toByteArray()))
    private fun notFound() = reply(404, "text/plain", ByteArrayInputStream(ByteArray(0)))

    private fun reply(status: Int, type: String, body: InputStream, headers: Map<String, String> = emptyMap()) =
        WebResourceResponse(
            type, if (type.startsWith("text/") || type.endsWith("json")) "utf-8" else null, status,
            when (status) { 200 -> "OK"; 206 -> "Partial Content"; else -> "Not Found" }, headers, body,
        )

    companion object {
        const val HOST = "sonora.localhost"
        const val ORIGIN = "https://$HOST"

        private val TYPES = mapOf(
            "html" to "text/html", "js" to "text/javascript", "css" to "text/css", "png" to "image/png",
            "svg" to "image/svg+xml", "woff2" to "font/woff2", "txt" to "text/plain",
        )
        private val AUDIO_TYPES = mapOf(
            "mp3" to "audio/mpeg", "flac" to "audio/flac", "m4a" to "audio/mp4", "m4b" to "audio/mp4", "mp4" to "audio/mp4",
            "aac" to "audio/aac", "ogg" to "audio/ogg", "oga" to "audio/ogg", "opus" to "audio/ogg", "wav" to "audio/wav",
        )

        /** Versteht „bytes=a-b“ und „bytes=a-“. Anderes wird mit der ganzen Datei beantwortet. */
        fun parseRange(header: String, total: Long): LongRange? {
            val match = Regex("bytes=(\\d+)-(\\d*)").matchEntire(header.trim()) ?: return null
            val first = match.groupValues[1].toLongOrNull() ?: return null
            val last = minOf(match.groupValues[2].toLongOrNull() ?: (total - 1), total - 1)
            return if (first <= last) first..last else null
        }
    }
}

/**
 * Die WebView wertet „Range“ zusätzlich selbst aus: Sie fragt nach der Gesamtlänge und überspringt dann
 * den Anfang der Datei. [input] steht aber schon an der richtigen Stelle, also wird dieses erste
 * Überspringen nur bestätigt. So stimmt das Ergebnis, egal ob die WebView überspringt oder nicht.
 * Das Ende des Bereichs beachtet sie nicht, darum hört der Strom dort von selbst auf.
 */
class RangeStream(input: InputStream, span: LongRange, private val total: Long) : FilterInputStream(input) {
    private var virtual = span.first
    private var left = span.last - span.first + 1
    private var reading = false

    override fun available(): Int = minOf(if (reading) left else total, Int.MAX_VALUE.toLong()).toInt()

    override fun skip(n: Long): Long {
        if (reading || virtual == 0L) return super.skip(minOf(n, left)).also { left -= it }
        val skipped = minOf(n, virtual)
        virtual -= skipped
        return skipped
    }

    override fun read(): Int {
        reading = true
        if (left <= 0) return -1
        return super.read().also { if (it >= 0) left-- }
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        reading = true
        if (left <= 0) return if (len == 0) 0 else -1
        return super.read(b, off, minOf(len.toLong(), left).toInt()).also { if (it > 0) left -= it }
    }
}
