package app.sonora.player

import android.app.Activity
import android.app.Application
import android.app.Service

class SonoraApp : Application() {
    val library by lazy { MusicLibrary(this) }
    val covers by lazy { CoverLoader(this) }

    override fun onCreate() {
        super.onCreate()
        library.addListener { covers.forgetMissing() }
        library.refresh()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN) covers.trim()
    }
}

val Activity.sonora get() = application as SonoraApp
val Service.sonora get() = application as SonoraApp
