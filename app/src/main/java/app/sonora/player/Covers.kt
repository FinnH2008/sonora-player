package app.sonora.player

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import java.io.ByteArrayOutputStream
import java.io.IOException

/** Albumcover aus dem Medienindex, verkleinert als JPEG. Aufrufe kommen von Hintergrund-Threads. */
class Covers(private val context: Context) {
    private data class Key(val albumId: Long, val size: Int)

    private val cache = object : LruCache<Key, ByteArray>(CACHE_BYTES) {
        // Leer = Album ohne Cover, zählt mit, damit auch diese Einträge begrenzt bleiben.
        override fun sizeOf(key: Key, value: ByteArray) = value.size + 64
    }

    fun jpeg(albumId: Long, size: Int): ByteArray? {
        val key = Key(albumId, size)
        val bytes = cache.get(key) ?: encode(albumId, size).also { cache.put(key, it) }
        return bytes.takeIf { it.isNotEmpty() }
    }

    fun clear() = cache.evictAll()

    private fun encode(albumId: Long, size: Int): ByteArray {
        val bitmap = bitmap(albumId, size) ?: return ByteArray(0)
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }

    fun bitmap(albumId: Long, size: Int): Bitmap? = try {
        if (Build.VERSION.SDK_INT >= 29) {
            val uri = ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, albumId)
            context.contentResolver.loadThumbnail(uri, Size(size, size), null)
        } else {
            legacy(ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId), size)
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    private fun legacy(uri: Uri, size: Int): Bitmap? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        var sample = 1
        while (minOf(options.outWidth, options.outHeight) / (sample * 2) >= size) sample *= 2
        options.inJustDecodeBounds = false
        options.inSampleSize = sample
        return context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
    }

    private companion object {
        const val CACHE_BYTES = 6 * 1024 * 1024
    }
}
