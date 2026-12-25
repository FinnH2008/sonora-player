package app.sonora.player

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Process
import android.system.Os
import android.util.Log
import java.io.File
import java.util.TimeZone
import java.util.zip.ZipInputStream

/**
 * Führt den Sonora-Kern aus: derselbe Server wie sonst zu Hause, auf Node in einem eigenen Prozess.
 * Stürzt er ab, startet Android ihn neu, während die Oberfläche stehen bleibt. Gesprochen wird über [Engine].
 */
class EngineService : Service() {
    private val binder = Binder()

    override fun onBind(intent: Intent): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        thread(name = "kern", stackSize = STACK_BYTES) {
            val code = try {
                run()
            } catch (e: Exception) {
                Log.e("Sonora", "Kern startet nicht", e)
                1
            }
            Log.w("Sonora", "Kern beendet: $code")
            // Node lässt sich je Prozess nur einmal starten.
            Process.killProcess(Process.myPid())
        }
    }

    private fun run(): Int {
        val program = unpack()
        val libraries = applicationInfo.nativeLibraryDir
        // Der Kern ruft `ffmpeg` beim Namen; Android führt nur Dateien aus dem Bibliotheksordner aus.
        val tools = File(filesDir, "bin").apply { mkdirs() }
        for (tool in listOf("ffmpeg", "ffprobe")) {
            val link = File(tools, tool)
            link.delete()
            Os.symlink("$libraries/lib$tool.so", link.path)
        }
        Os.setenv("PATH", "${tools.path}:${Os.getenv("PATH")}", true)
        Os.setenv("SONORA_SQLITE", "$libraries/libbetter_sqlite3.so", true)
        Os.setenv("HOME", filesDir.path, true)
        Os.setenv("TMPDIR", cacheDir.path, true)
        // Node fragt nicht Android nach der Uhrzeit vor Ort. Der Wecker braucht sie.
        Os.setenv("TZ", TimeZone.getDefault().id, true)
        System.loadLibrary("sonora")
        return runNode(
            arrayOf(
                "node", "--max-old-space-size=$HEAP_MB", "$program/engine/index.mjs",
                File(filesDir, "sonora").path, "$program/page", "$program/engine/migrations", Engine.socketFile(this).path,
            ),
        )
    }

    /** Packt Kern und Oberfläche nach jedem Update einmal aus. */
    private fun unpack(): File {
        val updatedAt = packageManager.getPackageInfo(packageName, 0).lastUpdateTime
        val parent = File(filesDir, "programm")
        val target = File(parent, updatedAt.toString())
        if (target.isDirectory) return target
        parent.deleteRecursively()
        val partial = File(parent, "teil")
        ZipInputStream(assets.open("sonora.zip").buffered()).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (entry.isDirectory) continue
                val file = File(partial, entry.name)
                file.parentFile?.mkdirs()
                file.outputStream().use(zip::copyTo)
            }
        }
        check(partial.renameTo(target)) { "Auspacken fehlgeschlagen" }
        return target
    }

    private external fun runNode(arguments: Array<String>): Int

    private companion object {
        const val HEAP_MB = 256
        const val STACK_BYTES = 8L * 1024 * 1024
    }
}

private fun thread(name: String, stackSize: Long, block: () -> Unit) = Thread(null, block, name, stackSize).start()
