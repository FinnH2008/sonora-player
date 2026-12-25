package app.sonora.player

import android.util.Base64
import android.webkit.JavascriptInterface

/** Aufrufe aus src/web/boot.ts. Sie kommen auf einem Hintergrund-Thread an. */
class WebBridge(private val activity: MainActivity) {
    private val updater get() = activity.sonora.updater

    private fun onMain(action: () -> Unit) = activity.runOnUiThread(action)

    @JavascriptInterface
    fun playback(json: String) {
        val state = NowPlaying.parse(json)
        onMain { PlaybackService.update(activity.applicationContext, state) }
    }

    @JavascriptInterface
    fun isHome(): Boolean = activity.isHomeEnabled()

    @JavascriptInterface
    fun toggleHome() = onMain { activity.toggleHome() }

    @JavascriptInterface
    fun openSettings() = onMain { activity.openAndroidSettings() }

    @JavascriptInterface
    fun updateState(): String = updater.stateJson()

    @JavascriptInterface
    fun lookForUpdate() = onMain { updater.lookNow(manual = true) }

    @JavascriptInterface
    fun installUpdate() = onMain { activity.installUpdate() }

    @JavascriptInterface
    fun setAutomaticUpdates(value: Boolean) = onMain { updater.isAutomatic = value }

    @JavascriptInterface
    fun share(name: String, type: String, base64: String) {
        val intent = ShareProvider.intent(activity, name, type, Base64.decode(base64, Base64.DEFAULT))
        onMain { activity.open(intent) }
    }
}
