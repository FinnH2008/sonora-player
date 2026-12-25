package app.sonora.player

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.net.LocalServerSocket
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.BatteryManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/** Wo der laufende Kern antwortet und womit sich die Oberfläche dort ausweist. */
data class EngineAddress(val origin: String, val token: String)

/**
 * Startet den Kern und spricht mit ihm: eine Zeile JSON je Nachricht, siehe src/engine/protocol.ts.
 * Alle Rückrufe kommen auf dem Hauptthread an.
 */
class Engine(private val context: Context, private val folders: MusicFolders) {
    var address: EngineAddress? = null
        private set
    var onReady: ((EngineAddress) -> Unit)? = null
    var onMusicChanged: (() -> Unit)? = null
    var onAlarm: ((Long?) -> Unit)? = null
    /** So viele Titel fehlen dem Koffer noch, null = er lädt nicht. */
    var onLoading: ((Int?) -> Unit)? = null

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var isStarted = false
    @Volatile private var line: LocalSocket? = null
    @Volatile private var isNetworkFree = false

    fun start() {
        if (isStarted) return
        isStarted = true
        listen()
        bind()
        if (folders.hasPermission()) watchMusic()
        val power = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = sendCharging(intent)
        }
        val filter = IntentFilter(Intent.ACTION_POWER_CONNECTED).apply { addAction(Intent.ACTION_POWER_DISCONNECTED) }
        context.registerReceiver(power, filter)
        Koffer.observePlaces(context, ::sendPlaces)
        Koffer.observeNetwork(context) {
            isNetworkFree = it
            sendNetwork()
        }
    }

    /** Danach meldet Android neue Musik von selbst. */
    private fun watchMusic() {
        folders.observe(::sendMusic)
        sendMusic()
    }

    private fun bind() {
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, service: IBinder) = Unit
            // Android startet den Prozess von selbst neu; er meldet sich dann wieder über die Leitung.
            override fun onServiceDisconnected(name: ComponentName) = Unit
            override fun onBindingDied(name: ComponentName) {
                context.unbindService(this)
                bind()
            }
        }
        context.bindService(
            Intent(context, EngineService::class.java), connection, Context.BIND_AUTO_CREATE or Context.BIND_IMPORTANT,
        )
    }

    private fun listen() {
        val file = socketFile(context)
        file.delete()
        val socket = LocalSocket()
        socket.bind(LocalSocketAddress(file.path, LocalSocketAddress.Namespace.FILESYSTEM))
        val server = LocalServerSocket(socket.fileDescriptor)
        thread(name = "leitung", isDaemon = true) {
            while (true) {
                try {
                    read(server.accept())
                } catch (e: IOException) {
                    Log.w("Sonora", "Leitung zum Kern unterbrochen", e)
                }
                line = null
                main.post {
                    address = null
                    onLoading?.invoke(null)
                }
            }
        }
    }

    private fun read(socket: LocalSocket) = socket.use {
        line = socket
        sendNetwork()
        sendPlaces()
        sendMusic()
        sendCharging(null)
        socket.inputStream.bufferedReader().forEachLine { text ->
            val message = JSONObject(text)
            main.post { receive(message) }
        }
    }

    private fun receive(message: JSONObject) {
        when (message.getString("type")) {
            "ready" -> EngineAddress(message.getString("origin"), message.getString("token")).let {
                address = it
                onReady?.invoke(it)
            }
            "changed" -> onMusicChanged?.invoke()
            "alarm" -> onAlarm?.invoke(if (message.isNull("at")) null else message.getLong("at"))
            "loading" -> onLoading?.invoke(if (message.isNull("left")) null else message.getInt("left"))
        }
    }

    private fun sendMusic() = worker.execute {
        if (!folders.hasPermission()) return@execute
        send(JSONObject().put("type", "music").put("folders", JSONArray(folders.find().toList())))
    }

    private fun sendPlaces() = worker.execute {
        val places = Koffer.places(context).map { (name, folder) ->
            JSONObject().put("path", folder.path).put("name", name)
        }
        send(JSONObject().put("type", "places").put("places", JSONArray(places)))
    }

    private fun sendNetwork() = worker.execute {
        send(JSONObject().put("type", "network").put("isFree", isNetworkFree))
    }

    private fun sendCharging(event: Intent?) {
        val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val charging = when (event?.action) {
            Intent.ACTION_POWER_CONNECTED -> true
            Intent.ACTION_POWER_DISCONNECTED -> false
            else -> (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        }
        worker.execute { send(JSONObject().put("type", "charging").put("value", charging)) }
    }

    private fun send(message: JSONObject) {
        try {
            line?.outputStream?.write("$message\n".toByteArray())
        } catch (e: IOException) {
            // Beim nächsten Start des Kerns kommt alles noch einmal.
            Log.w("Sonora", "Kern nicht erreicht", e)
        }
    }

    companion object {
        fun socketFile(context: Context) = File(context.filesDir, "kern.sock")
    }
}
