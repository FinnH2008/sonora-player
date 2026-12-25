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
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import android.widget.Toast

/** Zeigt die Sonora-Oberfläche. Sie kommt samt Musik vom Kern, siehe [Engine]. */
class MainActivity : Activity() {
    private var web: WebView? = null
    private var multicast: WifiManager.MulticastLock? = null
    private var picked: ValueCallback<Array<Uri>>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        if (sonora.folders.hasPermission()) start() else askPermissions()
    }

    override fun onStart() {
        super.onStart()
        // Die Berechtigung kann in den Einstellungen erteilt worden sein.
        if (web == null && sonora.folders.hasPermission()) start()
        // Ohne sie verschluckt Android die Antworten von Lautsprechern im Heimnetz.
        multicast = applicationContext.getSystemService(WifiManager::class.java)
            .createMulticastLock("sonora:suche").apply { acquire() }
        sonora.updater.isVisible = true
        sonora.updater.installWhenIdle()
    }

    override fun onStop() {
        multicast?.release()
        multicast = null
        sonora.updater.isVisible = false
        sonora.updater.installWhenIdle()
        super.onStop()
    }

    override fun onDestroy() {
        web?.let {
            sonora.controls = null
            sonora.engine.onReady = null
            sonora.engine.onMusicChanged = null
            sonora.updater.onChange = null
            PlaybackService.stop(this)
            (it.parent as? ViewGroup)?.removeView(it)
            it.destroy()
        }
        web = null
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        if (sonora.folders.hasPermission()) {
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
        // Ohne ihn gäbe es weder Rückfragen noch die Dateiauswahl für Cover und Playlists.
        view.webChromeClient = Chrome()
        view.addJavascriptInterface(WebBridge(this), "SonoraNative")
        findViewById<ViewGroup>(R.id.root).addView(
            view, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        notice(getString(R.string.starting))
        sonora.controls = { action, seconds -> run("action('$action'${seconds?.let { ",$it" }.orEmpty()})") }
        sonora.updater.onChange = { run("updateChanged()") }
        sonora.engine.apply {
            onMusicChanged = { run("libraryChanged()") }
            onReady = ::show
            start()
            address?.let(::show)
        }
        sonora.updater.start()
    }

    /** Auch nach einem Neustart des Kerns: Er vergibt dann einen neuen Schlüssel. */
    private fun show(address: EngineAddress) {
        val view = web ?: return
        CookieManager.getInstance().setCookie(
            address.origin, "sonora_session=${address.token}; Path=/; HttpOnly; SameSite=Strict",
        ) {
            if (web !== view) return@setCookie
            if (view.url?.startsWith("${address.origin}/") == true) run("libraryChanged()")
            else view.loadUrl("${address.origin}/")
        }
    }

    private fun run(call: String) {
        web?.evaluateJavascript("window.sonoraLocal && sonoraLocal.$call", null)
    }

    private inner class Client : WebViewClient() {
        override fun onPageCommitVisible(view: WebView, url: String) {
            findViewById<View>(R.id.notice).visibility = View.GONE
        }

        /** Die App zeigt nur sich selbst; Links nach draußen öffnet der Browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == "127.0.0.1") return false
            open(Intent(Intent.ACTION_VIEW, request.url))
            return true
        }

        /** Bei Speichermangel beendet Android den Anzeigeprozess. Dann neu aufbauen statt abstürzen. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams,
        ): Boolean {
            picked?.onReceiveValue(null)
            picked = callback
            // Android kennt für viele Playlist-Dateien keinen Typ, deshalb stehen alle zur Wahl.
            val images = params.acceptTypes.all { it.startsWith("image/") }
            val intent = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(if (images && params.acceptTypes.isNotEmpty()) "image/*" else "*/*")
            try {
                startActivityForResult(intent, PICK_FILE)
            } catch (_: ActivityNotFoundException) {
                picked = null
                return false
            }
            return true
        }
    }

    @Deprecated("Ersatz gibt es nur mit AndroidX")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (code != PICK_FILE) return
        picked?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data))
        picked = null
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
        val wanted = mutableListOf(MusicFolders.PERMISSION)
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        requestPermissions(wanted.toTypedArray(), 1)
    }

    /** Nach endgültigem Ablehnen zeigt Android keine Abfrage mehr, dann hilft nur die App-Info. */
    private fun grant() {
        if (shouldShowRequestPermissionRationale(MusicFolders.PERMISSION)) askPermissions()
        else open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    /** Ohne diese Erlaubnis fragt Android vor jedem Update, auf alten Geräten geht es sonst gar nicht. */
    fun installUpdate() {
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this, R.string.allow_install, Toast.LENGTH_LONG).show()
            open(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", packageName, null)))
        } else {
            sonora.updater.install()
        }
    }

    private fun notice(text: String) {
        findViewById<View>(R.id.notice).visibility = View.VISIBLE
        findViewById<TextView>(R.id.notice_text).text = text
        findViewById<View>(R.id.notice_button).visibility = View.GONE
    }

    private fun message(text: Int, button: Int, action: () -> Unit) = message(getString(text), button, action)

    private fun message(text: String, button: Int, action: () -> Unit) {
        notice(text)
        findViewById<TextView>(R.id.notice_button).apply {
            visibility = View.VISIBLE
            setText(button)
            setOnClickListener { action() }
        }
    }

    fun open(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.settings_missing, Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        /** Älteren fehlen CSS-Funktionen, die die Oberfläche braucht. */
        const val MIN_WEBVIEW = 111
        const val PICK_FILE = 2
    }
}
