package app.sonora.player

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import android.widget.ImageView
import java.io.IOException
import java.util.concurrent.Executors

/** Lädt Albumcover im Hintergrund. Der Zwischenspeicher bleibt klein, das Z5 Compact hat nur 2 GB RAM. */
class CoverLoader(private val context: Context) {
    private data class Key(val albumId: Long, val size: Int)

    private val main = Handler(Looper.getMainLooper())
    private val workers = Executors.newFixedThreadPool(2)
    private val cache = object : LruCache<Key, Bitmap>(CACHE_BYTES) {
        override fun sizeOf(key: Key, value: Bitmap) = value.allocationByteCount
    }
    /** Alben ohne Cover, damit sie beim Scrollen nicht ständig neu geöffnet werden. */
    private val missing = mutableSetOf<Long>()

    fun into(view: ImageView, albumId: Long, size: Int) {
        val key = Key(albumId, size)
        if (view.tag == key) return
        view.tag = key
        view.setImageResource(R.drawable.cover_fallback)
        load(albumId, size) { bitmap ->
            if (bitmap != null && view.tag == key) view.setImageBitmap(bitmap)
        }
    }

    /** [done] läuft auf dem Hauptthread, bei einem Treffer im Zwischenspeicher sofort. */
    fun load(albumId: Long, size: Int, done: (Bitmap?) -> Unit) {
        val key = Key(albumId, size)
        val cached = cache.get(key)
        if (cached != null || albumId in missing) {
            done(cached)
            return
        }
        workers.execute {
            val bitmap = decode(albumId, size)
            main.post {
                if (bitmap != null) cache.put(key, bitmap) else missing += albumId
                done(bitmap)
            }
        }
    }

    /** Nach einer Änderung der Mediathek können Cover dazugekommen sein. */
    fun forgetMissing() = missing.clear()

    fun trim() = cache.evictAll()

    private fun decode(albumId: Long, size: Int): Bitmap? = try {
        if (Build.VERSION.SDK_INT >= 29) {
            val uri = ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, albumId)
            context.contentResolver.loadThumbnail(uri, Size(size, size), null)
        } else {
            decodeLegacy(ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId), size)
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    private fun decodeLegacy(uri: Uri, size: Int): Bitmap? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        var sample = 1
        while (minOf(options.outWidth, options.outHeight) / (sample * 2) >= size) sample *= 2
        options.inJustDecodeBounds = false
        options.inSampleSize = sample
        return context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
    }

    companion object {
        private const val CACHE_BYTES = 12 * 1024 * 1024
        const val SMALL = 160
        const val LARGE = 720
    }
}
