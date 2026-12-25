package app.sonora.player

import android.app.Application
import android.content.Context

/** Läuft in zwei Prozessen: Oberfläche und Kern. Deshalb entsteht hier alles erst bei Bedarf. */
class SonoraApp : Application() {
    val folders by lazy { MusicFolders(this) }
    val engine by lazy {
        Engine(this, folders).also { engine -> 
            engine.onAlarm = { Alarm.set(this, it) }
            engine.onLoading = { KofferService.update(this, it) }
        }
    }
    val updater by lazy { Updater(this).also { it.isBusy = { PlaybackService.isPlaying() || KofferService.isLoading } } }

    /** Steuert die gerade offene Oberfläche. Der Dienst gibt darüber Tastendrücke weiter. */
    var controls: ((action: String, seconds: Double?) -> Unit)? = null
}

val Context.sonora get() = applicationContext as SonoraApp
