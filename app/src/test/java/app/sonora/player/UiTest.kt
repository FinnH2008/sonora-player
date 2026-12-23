package app.sonora.player

import android.Manifest
import android.content.ComponentName
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.widget.ListView
import android.widget.TextView
import java.io.File
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowMediaPlayer
import org.robolectric.shadows.util.DataSource

/** Android 7.1 = Xperia Z5 Compact, Android 13 = XCover Pro. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [25, 33], qualifiers = "w360dp-h640dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UiTest {
    private val app get() = RuntimeEnvironment.getApplication() as SonoraApp
    private val songs = listOf(
        listOf(1L, "Abendlicht", "Die Beispiele", "Erste Platte", 10L, 187_000L, 1001),
        listOf(2L, "Bahnsteig 4", "Die Beispiele", "Erste Platte", 10L, 215_000L, 1002),
        listOf(3L, "Nachtfahrt", "<unknown>", "Mitschnitt", 11L, 3_723_000L, 0),
    )

    @Before fun musik() {
        songs.forEach {
            ShadowMediaPlayer.addMediaInfo(
                DataSource.toDataSource(app, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.buildUpon().appendPath("${it[0]}").build()),
                ShadowMediaPlayer.MediaInfo((it[5] as Long).toInt(), 0),
            )
        }
    }

    private fun loadLibrary() {
        shadowOf(app).grantPermissions(MusicLibrary.PERMISSION, Manifest.permission.POST_NOTIFICATIONS)
        FakeMedia.rows = songs
        Robolectric.setupContentProvider(FakeMedia::class.java, MediaStore.AUTHORITY)
        app.library.refresh()
        settle { app.library.loaded }
        assertTrue("Mediathek nicht geladen", app.library.loaded)
    }

    /** Wartet auf Hintergrund-Threads und arbeitet den Hauptthread ab. */
    private fun settle(done: () -> Boolean = { false }) {
        repeat(100) {
            ShadowLooper.idleMainLooper()
            if (done()) return
            Thread.sleep(5)
        }
    }

    private fun start(): Pair<MainActivity, PlaybackService> {
        val service = Robolectric.setupService(PlaybackService::class.java)
        shadowOf(app).setComponentNameAndServiceForBindService(
            ComponentName(app, PlaybackService::class.java), service.onBind(Intent()),
        )
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        settle()
        return activity to service
    }

    private fun MainActivity.text(id: Int) = findViewById<TextView>(id).text.toString()
    private fun MainActivity.list() = findViewById<ListView>(R.id.list)
    private fun MainActivity.tap(position: Int) {
        list().performItemClick(View(this), position, position.toLong())
        settle()
    }

    /** Nur zum Ansehen: build/screens. */
    private fun shot(view: View, name: String) {
        // Robolectric zeichnet erst ab Android 8.
        if (Build.VERSION.SDK_INT < 26) return
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val file = File("build/screens/$name-${Build.VERSION.SDK_INT}.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun `ohne Berechtigung erklaert die App, was fehlt`() {
        val (activity, _) = start()
        assertEquals(View.VISIBLE, activity.findViewById<View>(R.id.grant).visibility)
        assertEquals(activity.getString(R.string.empty_permission), activity.text(R.id.empty_text))
        shot(activity.window.decorView, "berechtigung")
    }

    @Test fun `Titel antippen spielt ab und zeigt den Miniplayer`() {
        loadLibrary()
        val (activity, service) = start()
        assertEquals(3, activity.list().count)
        activity.tap(1)
        assertEquals("Bahnsteig 4", service.current?.title)
        assertTrue(service.isPlaying)
        assertEquals("Bahnsteig 4", activity.text(R.id.mini_title))
        shot(activity.window.decorView, "titel")

        val playing = Robolectric.buildActivity(NowPlayingActivity::class.java).setup().get()
        settle()
        assertEquals("Bahnsteig 4", playing.findViewById<TextView>(R.id.track_title).text.toString())
        shot(playing.window.decorView, "player")
        service.pause()
        assertFalse(service.isPlaying)
    }

    @Test fun `am Titelende geht es weiter und am Schluss ist Stille`() {
        loadLibrary()
        val (activity, service) = start()
        activity.tap(1)
        ShadowLooper.idleMainLooper(216, TimeUnit.SECONDS)
        assertEquals("Nachtfahrt", service.current?.title)
        assertTrue(service.isPlaying)
        ShadowLooper.idleMainLooper(3_724, TimeUnit.SECONDS)
        assertFalse(service.isPlaying)
        assertEquals(0, service.positionMs)
    }

    @Test fun `nach einem Neustart steht der letzte Titel an derselben Stelle bereit`() {
        loadLibrary()
        val (activity, service) = start()
        activity.tap(0)
        service.seekTo(42_000)
        settle()
        service.pause()
        val again = Robolectric.setupService(PlaybackService::class.java)
        assertEquals("Abendlicht", again.current?.title)
        assertEquals(42_000, again.positionMs)
        assertFalse(again.isPlaying)
        again.play()
        settle()
        assertTrue(again.isPlaying)
        assertTrue(again.positionMs >= 42_000)
    }

    @Test fun `kaputte Datei wird uebersprungen`() {
        ShadowMediaPlayer.addException(
            DataSource.toDataSource(app, MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.buildUpon().appendPath("1").build()),
            java.io.IOException("kaputt"),
        )
        loadLibrary()
        val (activity, service) = start()
        activity.tap(0)
        assertEquals("Bahnsteig 4", service.current?.title)
        assertTrue(service.isPlaying)
    }

    @Suppress("DEPRECATION")
    @Test fun `Album oeffnen, zurueck und suchen`() {
        loadLibrary()
        val (activity, _) = start()
        activity.findViewById<View>(R.id.tab_albums).performClick()
        assertEquals(2, activity.list().count)
        settle()
        shot(activity.window.decorView, "alben")
        activity.tap(0)
        assertEquals("Erste Platte", activity.text(R.id.title))
        assertEquals(2, activity.list().count)
        activity.onBackPressed()
        assertEquals("Sonora", activity.text(R.id.title))
        activity.findViewById<View>(R.id.search_button).performClick()
        activity.findViewById<TextView>(R.id.search).text = "mitsch"
        assertEquals(1, activity.list().count)
    }

    @Test fun `Startbildschirm-Modus ist anfangs aus`() {
        val info = app.packageManager.getActivityInfo(
            ComponentName(app, "app.sonora.player.HomeAlias"), PackageManager.MATCH_DISABLED_COMPONENTS,
        )
        assertFalse(info.enabled)
        assertNull(app.packageManager.resolveActivity(Intent(Settings.ACTION_HOME_SETTINGS).setPackage(app.packageName), 0))
    }
}

/** Steht für Androids Medienindex. */
class FakeMedia : ContentProvider() {
    override fun onCreate() = true
    override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, sort: String?) =
        MatrixCursor(columns ?: emptyArray()).apply { rows.forEach { addRow(it) } }
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0

    companion object {
        var rows: List<List<Any>> = emptyList()
    }
}
