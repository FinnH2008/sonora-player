package app.sonora.player

import android.app.AlarmManager
import android.app.Application
import android.content.Intent
import android.net.Uri
import java.io.File
import java.net.ServerSocket
import java.security.MessageDigest
import kotlin.concurrent.thread
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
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
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [25, 33])
class PlayerTest {
    private val app: Application get() = RuntimeEnvironment.getApplication()
    private val apk = ByteArray(200_000) { it.toByte() }
    private val pages = mutableMapOf<String, ByteArray>()
    private lateinit var github: ServerSocket

    @Before
    fun startGithub() {
        github = ServerSocket(0)
        thread(isDaemon = true) {
            runCatching {
                while (true) github.accept().use { socket ->
                    val request = socket.getInputStream().bufferedReader()
                    val body = pages.getValue(request.readLine().split(' ')[1])
                    while (request.readLine().isNotEmpty()) Unit
                    socket.getOutputStream().apply {
                        write("HTTP/1.1 200 OK\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray())
                        write(body)
                        flush()
                    }
                }
            }
        }
    }

    @After
    fun stopGithub() = github.close()

    private fun release(version: String, sha256: String = sha(apk)): Updater {
        val base = "http://127.0.0.1:${github.localPort}"
        pages["/app.apk"] = apk
        pages["/latest"] = releaseJson(version, "$base/app.apk", "sha256:$sha256").toString().toByteArray()
        return Updater(app, "$base/latest")
    }

    private fun sha(data: ByteArray) =
        MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

    private fun releaseJson(version: String, url: String, digest: String?) = JSONObject(
        """{"tag_name":"v$version","assets":[
            {"name":"SHA256SUMS","state":"uploaded","browser_download_url":"x"},
            {"name":"Sonora-Android-$version.apk","state":"uploaded","size":${apk.size},"browser_download_url":"$url"}]}""",
    ).apply { getJSONArray("assets").getJSONObject(1).putOpt("digest", digest) }

    private fun Updater.await(status: String): JSONObject {
        repeat(200) {
            ShadowLooper.idleMainLooper()
            val state = JSONObject(stateJson())
            if (state.getString("status") == status) return state
            Thread.sleep(20)
        }
        throw AssertionError("Bleibt bei ${stateJson()}")
    }

    @Test
    fun `erkennt nur echte neuere Fassungen`() {
        assertTrue(Offer.isNewer("0.10.0", "0.9.9"))
        assertFalse(Offer.isNewer("0.3.0", "0.3.0"))
        assertFalse(Offer.isNewer("0.2.9", "0.3.0"))
        assertFalse(Offer.isNewer("0.4.0-beta", "0.3.0"))
    }

    @Test
    fun `nimmt ohne Prüfsumme nichts an`() {
        assertNull(Offer.read(releaseJson("9.0.0", "x", null)))
        assertEquals("9.0.0", Offer.read(releaseJson("9.0.0", "x", "sha256:" + "a".repeat(64)))?.version)
    }

    @Test
    fun `lädt eine neue Fassung und prüft sie`() {
        val updater = release("99.0.0")
        updater.isBusy = { true }
        updater.lookNow(manual = true)
        val state = updater.await("ready")
        assertEquals("99.0.0", state.getString("version"))
        assertArrayEquals(apk, File(app.cacheDir, "update/99.0.0.apk").readBytes())
    }

    @Test
    fun `verwirft eine beschädigte Datei`() {
        val updater = release("99.0.0", sha256 = "0".repeat(64))
        updater.lookNow(manual = true)
        assertEquals("Datei beschädigt", updater.await("failed").getString("problem"))
        assertEquals(emptyList<String>(), File(app.cacheDir, "update").list().orEmpty().toList())
    }

    @Test
    fun `bleibt bei der aktuellen Fassung`() {
        val updater = release("0.0.1")
        updater.lookNow(manual = true)
        updater.await("current")
    }

    @Test
    fun `spielt erst ein, wenn keine Musik läuft`() {
        var playing = true
        val updater = release("99.0.0")
        updater.isBusy = { playing }
        updater.isVisible = true
        updater.lookNow(manual = true)
        updater.await("ready")
        updater.installWhenIdle()
        assertEquals("ready", JSONObject(updater.stateJson()).getString("status"))
        playing = false
        updater.installWhenIdle()
        assertEquals("installing", JSONObject(updater.stateJson()).getString("status"))
    }

    @Test
    fun `lässt sich abschalten`() {
        val updater = release("99.0.0")
        updater.isAutomatic = false
        updater.isVisible = true
        updater.lookNow(manual = true)
        updater.await("ready")
        updater.installWhenIdle()
        assertEquals("ready", JSONObject(updater.stateJson()).getString("status"))
        assertFalse(JSONObject(Updater(app).stateJson()).getBoolean("automatic"))
    }

    @Test
    fun `findet den obersten Musikordner`() {
        assertEquals("/storage/emulated/0/Music", MusicFolders.topFolder("/storage/emulated/0/Music/A/1.mp3"))
        assertEquals("/storage/1A2B-3C4D/Musik", MusicFolders.topFolder("/storage/1A2B-3C4D/Musik/1.mp3"))
        assertEquals("/storage/1A2B-3C4D", MusicFolders.topFolder("/storage/1A2B-3C4D/1.mp3"))
    }

    @Test
    fun `überlässt den Koffer dem Kern`() {
        assertTrue(MusicFolders.isPrivate("/storage/1A2B-3C4D/Android/data/app.sonora.player/files/Koffer/A/1.mp3"))
        assertFalse(MusicFolders.isPrivate("/storage/emulated/0/Music/Android/1.mp3"))
        val folders = listOf("a", "b", "c").map(::File)
        assertEquals(listOf("Handyspeicher", "SD-Karte"), Koffer.name(folders.take(2)).map { it.first })
        assertEquals(listOf("Handyspeicher", "SD-Karte 1", "SD-Karte 2"), Koffer.name(folders).map { it.first })
    }

    @Test
    fun `hält das Handy wach, solange der Koffer lädt`() {
        KofferService.update(app, 2)
        assertTrue(KofferService.isLoading)
        assertEquals(KofferService::class.java.name, shadowOf(app).nextStartedService.component!!.className)
        val service = Robolectric.buildService(KofferService::class.java).create()
        assertEquals("Noch 2 Titel", shadowOf(shadowOf(service.get()).lastForegroundNotification).contentText)
        KofferService.update(app, 1)
        assertNull(shadowOf(app).nextStartedService)
        assertFalse(shadowOf(service.get()).isStoppedBySelf)
        KofferService.update(app, null)
        assertTrue(shadowOf(service.get()).isStoppedBySelf)
        assertFalse(KofferService.isLoading)
        service.destroy()
    }

    @Test
    fun `stellt den Wecker eine Minute vorher und nach einem Neustart wieder`() {
        val alarms = shadowOf(app.getSystemService(AlarmManager::class.java))
        val at = System.currentTimeMillis() + 3_600_000
        Alarm.set(app, at)
        assertEquals(at - 60_000, alarms.peekNextScheduledAlarm()!!.triggerAtMs)
        alarms.scheduledAlarms.clear()
        AlarmReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(at - 60_000, alarms.peekNextScheduledAlarm()!!.triggerAtMs)
        Alarm.set(app, null)
        assertNull(alarms.peekNextScheduledAlarm())
    }

    @Test
    fun `teilt nur die eigene Datei`() {
        ShareProvider.intent(app, "../karte.png", "image/png", byteArrayOf(1, 2, 3))
        val provider = Robolectric.setupContentProvider(ShareProvider::class.java, "app.sonora.player.teilen")
        val uri = Uri.parse("content://app.sonora.player.teilen/karte.png")
        provider.openFile(uri, "r").use { assertEquals(3L, it.statSize) }
        val outside = Uri.parse("content://app.sonora.player.teilen/..%2F..%2Ffiles%2Fsonora")
        assertTrue(runCatching { provider.openFile(outside, "r") }.isFailure)
    }

    @Test
    fun `liest, was gerade spielt`() {
        assertNull(NowPlaying.parse("{}"))
        val state = NowPlaying.parse(
            """{"title":"A","artist":"B","album":"C","cover":"/c","playing":true,"positionMs":5,"durationMs":9,"speed":1.5}""",
        )
        assertEquals(NowPlaying("A", "B", "C", "/c", true, 5, 9, 1.5f), state)
    }
}
