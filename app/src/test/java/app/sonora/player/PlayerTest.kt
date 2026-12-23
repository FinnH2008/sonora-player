package app.sonora.player

import android.Manifest
import android.app.Notification
import android.content.ComponentName
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.AssetFileDescriptor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.webkit.WebView
import android.widget.TextView
import java.io.ByteArrayInputStream
import java.io.File
import org.json.JSONArray
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper

/** Android 7.1 = Xperia Z5 Compact, Android 13 = XCover Pro. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [25, 33])
class PlayerTest {
    private val app get() = RuntimeEnvironment.getApplication() as SonoraApp

    private fun withMusic() {
        shadowOf(app).grantPermissions(MusicLibrary.PERMISSION, Manifest.permission.POST_NOTIFICATIONS)
        Robolectric.setupContentProvider(FakeMedia::class.java, MediaStore.AUTHORITY)
    }

    private fun get(path: String, vararg headers: Pair<String, String>) =
        app.server.respond(Uri.parse(LocalServer.ORIGIN + path), mapOf(*headers))

    @Test fun `Mediathek kommt mit allen Feldern an`() {
        withMusic()
        val songs = JSONArray(get("/local/library.json")!!.data.reader().readText())
        assertEquals(2, songs.length())
        val first = songs.getJSONObject(0)
        assertEquals("Abendlicht", first.getString("title"))
        assertEquals("Die Beispiele", first.getString("artist"))
        assertEquals("Albumnummer als Text, sonst rundet JavaScript", "5286149764535048353", first.get("albumId"))
        assertEquals(1994, first.getInt("year"))
        assertEquals("/sdcard/Music/1.mp3", first.getString("path"))
        assertEquals("unbekannt wird leer", "", songs.getJSONObject(1).getString("artist"))
        assertEquals("fehlende Spalte wird leer", "", first.getString("albumArtist"))
    }

    @Test fun `Musik wird ganz und in Teilen geliefert`() {
        withMusic()
        get("/local/library.json")
        val whole = get("/api/stream/trk-1?format=raw")!!
        assertEquals(200, whole.statusCode)
        assertArrayEquals(FakeMedia.AUDIO, whole.data.readBytes())
        val part = get("/api/stream/trk-1", "range" to "bytes=100-")!!
        assertEquals(206, part.statusCode)
        assertEquals("bytes 100-999/1000", part.responseHeaders["Content-Range"])
        assertArrayEquals(FakeMedia.AUDIO.copyOfRange(100, 1000), part.data.readBytes())
        assertEquals("audio/mpeg", part.mimeType)
        val middle = get("/api/stream/trk-1", "Range" to "bytes=100-149")!!
        assertArrayEquals(FakeMedia.AUDIO.copyOfRange(100, 150), middle.data.readBytes())
        assertEquals(404, get("/api/stream/trk-99")!!.statusCode)
    }

    @Test fun `Teilstrom stimmt mit und ohne Ueberspringen der WebView`() {
        fun stream() = RangeStream(ByteArrayInputStream(FakeMedia.AUDIO.copyOfRange(100, 1000)), 100L..999L, 1000)
        assertEquals(1000, stream().available())
        val skipping = stream()
        var left = 100L
        while (left > 0) left -= skipping.skip(left)
        assertEquals(FakeMedia.AUDIO[100].toInt(), skipping.read())
        assertEquals(5, skipping.skip(5))
        assertEquals(FakeMedia.AUDIO[106].toInt(), skipping.read())
        assertEquals(FakeMedia.AUDIO[100].toInt(), stream().read())
    }

    @Test fun `Range-Angaben`() {
        assertEquals(0L..9L, LocalServer.parseRange("bytes=0-9", 100))
        assertEquals(5L..99L, LocalServer.parseRange("bytes=5-500", 100))
        assertNull(LocalServer.parseRange("bytes=100-", 100))
        assertNull(LocalServer.parseRange("bytes=-5", 100))
    }

    @Test fun `Oberflaeche wird ausgeliefert, Fremdes nicht`() {
        val page = get("/")!!
        assertEquals("text/html", page.mimeType)
        assertTrue(page.data.reader().readText().contains("/boot.js"))
        assertEquals(404, get("/gibt-es-nicht.js")!!.statusCode)
        assertEquals(404, get("/api/v1/unbekannt")!!.statusCode)
        assertNull(app.server.respond(Uri.parse("https://example.com/"), emptyMap()))
    }

    @Test fun `Gespeicherter Stand uebersteht den Neustart`() {
        assertEquals("{}", get("/local/state.json")!!.data.reader().readText())
        app.saveState("""{"a":"ä"}""")
        assertEquals("""{"a":"ä"}""", get("/local/state.json")!!.data.reader().readText())
    }

    @Test fun `Dienst zeigt den Titel und gibt Tasten weiter`() {
        withMusic()
        val sent = mutableListOf<String>()
        app.controls = { action, _ -> sent += action }
        val json = { playing: Boolean ->
            """{"title":"Abendlicht","artist":"Die Beispiele","album":"Platte","cover":"x/trk-1?size=512","playing":$playing,"positionMs":5,"durationMs":9,"speed":1}"""
        }
        PlaybackService.update(app, NowPlaying.parse(json(false)))
        assertNull("Pause allein startet nichts", shadowOf(app).peekNextStartedService())
        PlaybackService.update(app, NowPlaying.parse(json(true)))
        val controller = Robolectric.buildService(PlaybackService::class.java, shadowOf(app).nextStartedService)
        val service = controller.create().startCommand(0, 1).get()
        ShadowLooper.idleMainLooper()
        val shown = shadowOf(service).lastForegroundNotification
        assertEquals("Abendlicht", shown.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(listOf("Voriger Titel", "Pause", "Nächster Titel"), shown.actions.map { it.title.toString() })
        service.onStartCommand(Intent("nexttrack"), 0, 2)
        assertEquals(listOf("nexttrack"), sent)

        PlaybackService.update(app, NowPlaying.parse(json(false)))
        val paused = shadowOf(service).lastForegroundNotification
        assertEquals("Abspielen", paused.actions[1].title.toString())
        assertFalse(shadowOf(service).isForegroundStopped)
        ShadowLooper.idleMainLooper(31, java.util.concurrent.TimeUnit.MINUTES)
        assertTrue("nach langer Pause beendet", shadowOf(service).isStoppedBySelf)
        controller.destroy()
    }

    @Test fun `ohne Berechtigung erklaert die App, was fehlt`() {
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        activity.onRequestPermissionsResult(1, arrayOf(MusicLibrary.PERMISSION), intArrayOf(PackageManager.PERMISSION_DENIED))
        assertEquals(View.VISIBLE, activity.findViewById<View>(R.id.notice).visibility)
        assertEquals(activity.getString(R.string.empty_permission), activity.findViewById<TextView>(R.id.notice_text).text)
    }

    @Test fun `mit Berechtigung laedt die Oberflaeche`() {
        withMusic()
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val web = activity.findViewById<android.view.ViewGroup>(R.id.root).getChildAt(0) as WebView
        assertEquals("${LocalServer.ORIGIN}/", shadowOf(web).lastLoadedUrl)
        assertNotNull(shadowOf(web).getJavascriptInterface("SonoraNative"))
        assertNotNull(app.controls)
    }

    @Test fun `Startbildschirm laesst sich ein- und ausschalten`() {
        withMusic()
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        activity.toggleHome()
        assertTrue(activity.isHomeEnabled())
        assertEquals(Settings.ACTION_HOME_SETTINGS, shadowOf(activity).nextStartedActivity.action)
        activity.toggleHome()
        assertEquals(
            PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
            app.packageManager.getComponentEnabledSetting(ComponentName(app, "app.sonora.player.HomeAlias")),
        )
    }
}

class FakeMedia : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, order: String?): MatrixCursor? {
        if (uri != MediaStore.Audio.Media.EXTERNAL_CONTENT_URI) return null
        // Wie Android 7: Diese Spalte kennt der Index hier nicht.
        require("album_artist" !in columns!!)
        val rows = listOf(
            mapOf("_id" to 1L, "title" to "Abendlicht", "artist" to "Die Beispiele", "album" to "Platte", "album_id" to 5286149764535048353L, "_data" to "/sdcard/Music/1.mp3", "year" to 1994),
            mapOf("_id" to 2L, "title" to "Nachtfahrt", "artist" to "<unknown>", "album" to "Mitschnitt", "_data" to "/sdcard/Music/2.flac"),
        )
        return MatrixCursor(columns).apply { rows.forEach { row -> addRow(columns.map { row[it] }) } }
    }

    override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor {
        if (uri.lastPathSegment != "1") throw java.io.FileNotFoundException()
        val file = File.createTempFile("musik", null).apply { writeBytes(AUDIO); deleteOnExit() }
        return AssetFileDescriptor(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY), 0, AUDIO.size.toLong())
    }

    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0

    companion object {
        val AUDIO = ByteArray(1000) { (it % 120).toByte() }
    }
}
