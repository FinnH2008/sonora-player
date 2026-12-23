package app.sonora.player

import android.app.Application
import android.content.Context

class SonoraApp : Application() {
    val library by lazy { MusicLibrary(this) }
    val covers by lazy { Covers(this) }
    private val state by lazy { StateFile(this) }
    val server by lazy { LocalServer(this, library, covers, state) }

    /** Steuert die gerade offene Oberfläche. Der Dienst gibt darüber Tastendrücke weiter. */
    var controls: ((action: String, seconds: Double?) -> Unit)? = null

    fun saveState(json: String) = state.write(json)

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN) covers.clear()
    }
}

val Context.sonora get() = applicationContext as SonoraApp
