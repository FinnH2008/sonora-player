package app.sonora.player

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import android.widget.Toast

/** Zeigt die Sonora-Oberfläche. Alles, was sie lädt, kommt aus [LocalServer]. */
class MainActivity : Activity() {
    private var web: WebView? = null
    private var stopObserving: (() -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        if (sonora.library.hasPermission()) start() else askPermissions()
    }

    override fun onStart() {
        super.onStart()
        // Die Berechtigung kann in den Einstellungen erteilt worden sein.
        if (web == null && sonora.library.hasPermission()) start()
    }

    override fun onStop() {
        run("flush()")
        super.onStop()
    }

    override fun onDestroy() {
        stopObserving?.invoke()
        web?.let {
            sonora.controls = null
            PlaybackService.stop(this)
            (it.parent as? ViewGroup)?.removeView(it)
            it.destroy()
        }
        web = null
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        if (sonora.library.hasPermission()) {
            if (web == null) start()
        } else {
            message(R.string.empty_permission, R.string.grant, ::grant)
        }
    }

    @Deprecated("Ersatz gibt es erst ab Android 13")
    override fun onBackPressed() {
        val view = web ?: return leave()
        // Offene Fenster wie der Player schließen zuerst.
        view.evaluateJavascript("window.sonoraLocal && sonoraLocal.back()") { closed ->
            if (closed == "true" || web !== view) return@evaluateJavascript
            if (view.canGoBack()) view.goBack() else leave()
        }
    }

    private fun leave() {
        // Als Startbildschirm gibt es nichts, wohin „Zurück“ führen könnte.
        if (!isHomeEnabled()) moveTaskToBack(true)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun start() {
        val version = webViewVersion()
        if (version in 1 until MIN_WEBVIEW) {
            message(getString(R.string.webview_old, version, MIN_WEBVIEW), R.string.webview_update) {
                open(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${webViewPackage()}")))
            }
            return
        }
        val view = try {
            WebView(this)
        } catch (_: RuntimeException) {
            message(getString(R.string.webview_missing), R.string.webview_update) {
                open(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview")))
            }
            return
        }
        web = view
        view.setBackgroundColor(Color.TRANSPARENT)
        view.isVerticalScrollBarEnabled = false
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            // Die Oberfläche hat feste Größen; große Systemschrift würde sie zerreißen.
            textZoom = 100
        }
        view.webViewClient = Client()
        view.addJavascriptInterface(WebBridge(this), "SonoraNative")
        findViewById<ViewGroup>(R.id.root).addView(
            view, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        findViewById<View>(R.id.notice).visibility = View.GONE
        sonora.controls = { action, seconds -> run("action('$action'${seconds?.let { ",$it" }.orEmpty()})") }
        stopObserving = sonora.library.observe {
            sonora.covers.clear()
            run("libraryChanged()")
        }
        view.loadUrl("${LocalServer.ORIGIN}/")
    }

    private fun run(call: String) {
        web?.evaluateJavascript("window.sonoraLocal && sonoraLocal.$call", null)
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
            sonora.server.respond(request.url, request.requestHeaders)

        /** Die App zeigt nur sich selbst; Links nach draußen öffnet der Browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == LocalServer.HOST) return false
            open(Intent(Intent.ACTION_VIEW, request.url))
            return true
        }

        /** Bei Speichermangel beendet Android den Anzeigeprozess. Dann neu aufbauen statt abstürzen. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }

    private fun webViewPackage() = if (Build.VERSION.SDK_INT >= 26) {
        WebView.getCurrentWebViewPackage()?.packageName
    } else {
        null
    } ?: "com.google.android.webview"

    /** 0 = unbekannt. */
    private fun webViewVersion(): Int = try {
        android.webkit.WebSettings.getDefaultUserAgent(this)
            .substringAfter("Chrome/", "").substringBefore('.').toIntOrNull() ?: 0
    } catch (_: RuntimeException) {
        0
    }

    private val homeAlias get() = ComponentName(this, "app.sonora.player.HomeAlias")

    fun isHomeEnabled() = packageManager.getComponentEnabledSetting(homeAlias) ==
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED

    fun toggleHome() {
        val enable = !isHomeEnabled()
        val state = if (enable) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
        packageManager.setComponentEnabledSetting(homeAlias, state, PackageManager.DONT_KILL_APP)
        // Welche App Startbildschirm ist, darf nur der Mensch in den Einstellungen festlegen.
        if (enable) open(Intent(Settings.ACTION_HOME_SETTINGS))
        else Toast.makeText(this, R.string.home_off, Toast.LENGTH_SHORT).show()
    }

    fun openAndroidSettings() = open(Intent(Settings.ACTION_SETTINGS))

    private fun askPermissions() {
        val wanted = mutableListOf(MusicLibrary.PERMISSION)
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        requestPermissions(wanted.toTypedArray(), 1)
    }

    /** Nach endgültigem Ablehnen zeigt Android keine Abfrage mehr, dann hilft nur die App-Info. */
    private fun grant() {
        if (shouldShowRequestPermissionRationale(MusicLibrary.PERMISSION)) askPermissions()
        else open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    private fun message(text: Int, button: Int, action: () -> Unit) = message(getString(text), button, action)

    private fun message(text: String, button: Int, action: () -> Unit) {
        findViewById<View>(R.id.notice).visibility = View.VISIBLE
        findViewById<TextView>(R.id.notice_text).text = text
        findViewById<TextView>(R.id.notice_button).apply {
            setText(button)
            setOnClickListener { action() }
        }
    }

    private fun open(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.settings_missing, Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        /** Älteren fehlen CSS-Funktionen, die die Oberfläche braucht. */
        const val MIN_WEBVIEW = 111
    }
}
