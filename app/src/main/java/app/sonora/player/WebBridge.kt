package app.sonora.player

import android.webkit.JavascriptInterface

/** Aufrufe aus web/src/boot.ts. Sie kommen auf einem Hintergrund-Thread an. */
class WebBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun saveState(json: String) = activity.sonora.saveState(json)

    @JavascriptInterface
    fun playback(json: String) {
        val state = NowPlaying.parse(json)
        activity.runOnUiThread { PlaybackService.update(activity.applicationContext, state) }
    }

    @JavascriptInterface
    fun isHome(): Boolean = activity.isHomeEnabled()

    @JavascriptInterface
    fun toggleHome() = activity.runOnUiThread { activity.toggleHome() }

    @JavascriptInterface
    fun openSettings() = activity.runOnUiThread { activity.openAndroidSettings() }
}
