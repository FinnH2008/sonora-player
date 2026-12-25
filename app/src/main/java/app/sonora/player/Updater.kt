package app.sonora.player

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import org.json.JSONObject

/** Eine Fassung auf GitHub. */
data class Offer(val version: String, val url: String, val size: Long, val sha256: String) {
    companion object {
        private val ASSET = Regex("^Sonora-Android-.*\\.apk$")
        private val DIGEST = Regex("^sha256:([0-9a-f]{64})$")
        private val VERSION = Regex("^(\\d+)\\.(\\d+)\\.(\\d+)$")

        /** Liest die Antwort von GitHub. Ohne Prüfsumme wird nichts angenommen. */
        fun read(release: JSONObject): Offer? {
            val assets = release.optJSONArray("assets") ?: return null
            val asset = (0 until assets.length()).map(assets::getJSONObject)
                .firstOrNull { ASSET.matches(it.optString("name")) && it.optString("state") == "uploaded" } ?: return null
            val sha256 = DIGEST.find(asset.optString("digest"))?.groupValues?.get(1) ?: return null
            return Offer(
                release.getString("tag_name").removePrefix("v"), asset.getString("browser_download_url"),
                asset.optLong("size"), sha256,
            )
        }

        /** Vorabfassungen wie 1.2.0-beta zählen nicht. */
        fun isNewer(next: String, current: String): Boolean {
            fun parse(version: String) = VERSION.find(version)?.groupValues?.drop(1)?.map(String::toInt)
            val a = parse(next) ?: return false
            val b = parse(current) ?: return false
            return a.zip(b).firstOrNull { (x, y) -> x != y }?.let { (x, y) -> x > y } ?: false
        }
    }
}

/**
 * Holt neue Fassungen aus dem GitHub-Repository und spielt sie ein. Ab Android 12 geht das still, sobald niemand
 * zusieht und keine Musik läuft. Ältere Geräte fragen beim Einspielen einmal nach, das schreibt Android vor.
 */
class Updater(private val context: Context, private val feed: String = FEED) {
    private val settings = context.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val folder = File(context.cacheDir, "update")
    private val installed = context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    private val look = object : Runnable {
        override fun run() {
            if (isAutomatic) lookNow(manual = false)
            main.postDelayed(this, LOOK_EVERY_MS)
        }
    }

    private var status = "idle"
    private var version: String? = null
    private var progress = 0.0
    private var problem: String? = null
    private var file: File? = null
    private var isLooking = false
    /** Diese Fassung wurde schon zur Bestätigung vorgelegt. Einmal je Start reicht. */
    private var asked: String? = null

    var onChange: (() -> Unit)? = null
    /** Ist die App gerade zu sehen, und läuft Musik? */
    var isVisible = false
    var isPlaying: () -> Boolean = { false }

    var isAutomatic: Boolean
        get() = settings.getBoolean("automatic", true)
        set(value) {
            settings.edit().putBoolean("automatic", value).apply()
            onChange?.invoke()
            if (value) lookNow(manual = false)
        }

    fun start() {
        main.removeCallbacks(look)
        main.postDelayed(look, FIRST_LOOK_MS)
    }

    /** Gegenstück: UpdateState in src/web/boot.ts */
    fun stateJson(): String = JSONObject()
        .put("status", status).put("current", installed).put("version", version ?: JSONObject.NULL)
        .put("progress", progress).put("problem", problem ?: JSONObject.NULL).put("automatic", isAutomatic)
        .toString()

    private fun set(status: String, problem: String? = null, progress: Double = this.progress) {
        this.status = status
        this.problem = problem
        this.progress = progress
        onChange?.invoke()
    }

    fun lookNow(manual: Boolean) {
        if (isLooking || status == "installing") return
        // Von selbst lädt Sonora nie über mobile Daten.
        val network = context.getSystemService(ConnectivityManager::class.java)
        if (!manual && network.isActiveNetworkMetered) return
        isLooking = true
        val before = status
        if (before != "ready") set("checking")
        worker.execute {
            val result = runCatching {
                val offer = connect(feed).run {
                    Offer.read(JSONObject(inputStream.bufferedReader().use { it.readText() }))
                }?.takeIf { Offer.isNewer(it.version, installed) }
                offer?.let { it to load(it) }
            }
            main.post {
                isLooking = false
                result.onSuccess { found ->
                    file = found?.second
                    version = found?.first?.version
                    if (found == null) set("current") else set("ready", progress = 1.0)
                    installWhenIdle()
                }.onFailure { error ->
                    Log.w("Sonora", "Kein Update möglich", error)
                    // Eine fertige Fassung bleibt gültig, auch wenn GitHub gerade schweigt.
                    if (before == "ready") set("ready")
                    else set("failed", if (error is ChecksumException) "Datei beschädigt" else "GitHub nicht erreichbar")
                }
            }
        }
    }

    private fun connect(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 20_000
        readTimeout = 30_000
        setRequestProperty("Accept", "application/vnd.github+json, application/octet-stream")
        if (responseCode != 200) throw IOException("$url: $responseCode")
    }

    private fun load(offer: Offer): File {
        val target = File(folder, "${offer.version}.apk")
        if (target.isFile && sha256(target) == offer.sha256) return target
        folder.deleteRecursively()
        folder.mkdirs()
        val partial = File(folder, "teil")
        var loaded = 0L
        var shown = 0.0
        main.post {
            version = offer.version
            set("loading", progress = 0.0)
        }
        connect(offer.url).inputStream.use { input ->
            partial.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    output.write(buffer, 0, count)
                    loaded += count
                    val now = if (offer.size > 0) minOf(1.0, loaded.toDouble() / offer.size) else 0.0
                    if (now - shown >= 0.02) {
                        shown = now
                        main.post { set("loading", progress = now) }
                    }
                }
            }
        }
        if (sha256(partial) != offer.sha256) {
            partial.delete()
            throw ChecksumException()
        }
        if (!partial.renameTo(target)) throw IOException("Umbenennen fehlgeschlagen")
        return target
    }

    /** Spielt ein, wenn es niemanden stört. Aufgerufen, wenn sich Sichtbarkeit oder Wiedergabe ändern. */
    fun installWhenIdle() {
        if (status != "ready" || !isAutomatic || isPlaying()) return
        val silent = Build.VERSION.SDK_INT >= 31 && context.packageManager.canRequestPackageInstalls()
        if (silent == isVisible) return
        if (!silent) {
            if (asked == version) return
            asked = version
        }
        install()
    }

    fun install() {
        val apk = file ?: return
        if (status != "ready") return
        set("installing")
        worker.execute {
            try {
                commit(apk)
            } catch (e: Exception) {
                Log.w("Sonora", "Einspielen fehlgeschlagen", e)
                main.post { set("ready") }
            }
        }
    }

    private fun commit(apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(apk.length())
            if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        installer.openSession(installer.createSession(params)).use { session ->
            session.openWrite("sonora.apk", 0, apk.length()).use { output ->
                apk.inputStream().use { it.copyTo(output) }
                session.fsync(output)
            }
            val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val result = PendingIntent.getBroadcast(
                context, 0, Intent(context, InstallReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or mutable,
            )
            session.commit(result.intentSender)
        }
    }

    /** `null`: Android fragt gerade nach. */
    fun installFinished(message: String?) = when (message) {
        null -> set("ready")
        else -> {
            Log.w("Sonora", "Einspielen abgelehnt: $message")
            set("ready", message)
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private class ChecksumException : IOException("Prüfsumme stimmt nicht")

    companion object {
        const val FEED = "https://api.github.com/repos/FinnH2008/sonora-player/releases/latest"
        private const val FIRST_LOOK_MS = 15_000L
        private const val LOOK_EVERY_MS = 6 * 60 * 60 * 1000L
    }
}

/** Hier meldet Android, wie das Einspielen ausging. Nach einem Erfolg läuft schon die neue Fassung. */
class InstallReceiver : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        val updater = context.sonora.updater
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                updater.installFinished(null)
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                if (updater.isVisible) context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            PackageInstaller.STATUS_SUCCESS -> Unit
            else -> updater.installFinished(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Unbekannt")
        }
    }
}
