package app.sonora.player

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.ListView
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private enum class Tab(val viewId: Int) { TRACKS(R.id.tab_tracks), ALBUMS(R.id.tab_albums), ARTISTS(R.id.tab_artists) }
    private class Detail(val title: String, val tracks: List<Track>)

    private val player = PlayerConnection(this, ::showPlayer)
    private val libraryListener = ::showLibrary
    private lateinit var adapter: LibraryAdapter
    private lateinit var list: ListView
    private lateinit var search: EditText
    private var tab = Tab.TRACKS
    private var detail: Detail? = null
    /** Listenposition der Übersicht, damit „Zurück“ dort landet, wo man war. */
    private var overviewPosition = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        tab = savedInstanceState?.getInt(KEY_TAB)?.let { Tab.entries.getOrNull(it) } ?: Tab.TRACKS

        adapter = LibraryAdapter(sonora.covers)
        list = findViewById(R.id.list)
        list.adapter = adapter
        list.emptyView = findViewById(R.id.empty)
        list.setOnItemClickListener { _, _, position, _ -> open(position) }

        // Als XML-Attribut wirkt das erst ab Android 12.
        findViewById<View>(R.id.mini_cover).clipToOutline = true

        search = findViewById(R.id.search)
        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable) = showLibrary()
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit
        })

        Tab.entries.forEach { entry ->
            findViewById<View>(entry.viewId).setOnClickListener {
                tab = entry
                detail = null
                showLibrary()
                list.setSelection(0)
            }
        }
        findViewById<View>(R.id.back).setOnClickListener { goBack() }
        findViewById<View>(R.id.search_button).setOnClickListener { showSearch(search.visibility != View.VISIBLE) }
        findViewById<View>(R.id.menu_button).setOnClickListener(::showMenu)
        findViewById<View>(R.id.shuffle_all).setOnClickListener { player.service?.shuffleAll(visibleTracks()) }
        findViewById<View>(R.id.grant).setOnClickListener { grant() }
        findViewById<View>(R.id.mini).setOnClickListener {
            startActivity(Intent(this, NowPlayingActivity::class.java))
        }
        findViewById<View>(R.id.mini_play).setOnClickListener { player.service?.toggle() }

        if (!sonora.library.hasPermission()) askPermissions()
    }

    override fun onStart() {
        super.onStart()
        sonora.library.addListener(libraryListener)
        // Die Berechtigung kann in den Einstellungen erteilt worden sein.
        if (!sonora.library.loaded) sonora.library.refresh()
        player.connect()
        showLibrary()
    }

    override fun onStop() {
        sonora.library.removeListener(libraryListener)
        player.disconnect()
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(KEY_TAB, tab.ordinal)
    }

    @Deprecated("Ersatz gibt es erst ab Android 13")
    override fun onBackPressed() {
        when {
            detail != null || search.visibility == View.VISIBLE -> goBack()
            // Als Startbildschirm gibt es nichts, wohin „Zurück“ führen könnte.
            isHomeEnabled() -> Unit
            else -> moveTaskToBack(true)
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        sonora.library.refresh()
        showLibrary()
    }

    private fun goBack() {
        if (detail != null) {
            detail = null
            showLibrary()
            list.setSelection(overviewPosition)
        } else {
            showSearch(false)
        }
    }

    private fun open(position: Int) {
        when (val item = adapter.items[position]) {
            is Track -> player.service?.playAll(visibleTracks(), position)
            is Album -> openDetail(item.title.ifEmpty { getString(R.string.unknown_album) }, item.tracks)
            is Artist -> openDetail(artistName(item.name), item.tracks)
        }
    }

    private fun openDetail(title: String, tracks: List<Track>) {
        overviewPosition = list.firstVisiblePosition
        hideKeyboard()
        detail = Detail(title, tracks)
        showLibrary()
        list.setSelection(0)
    }

    private fun visibleTracks() = adapter.items.filterIsInstance<Track>()

    private fun showLibrary() {
        val library = sonora.library
        val open = detail
        val query = search.text.toString().trim()
        fun hit(vararg texts: String?) = query.isEmpty() || texts.any { it?.contains(query, ignoreCase = true) == true }

        adapter.items = when {
            open != null -> open.tracks
            tab == Tab.TRACKS -> library.tracks.filter { hit(it.title, it.artist, it.album) }
            tab == Tab.ALBUMS -> library.albums.filter { hit(it.title, it.artist) }
            else -> library.artists.filter { hit(it.name) }
        }

        findViewById<TextView>(R.id.title).text = open?.title ?: getString(R.string.app_name)
        findViewById<View>(R.id.back).show(open != null)
        findViewById<View>(R.id.tabs).show(open == null)
        findViewById<View>(R.id.search_button).show(open == null)
        search.show(open == null && (search.visibility == View.VISIBLE || query.isNotEmpty()))
        findViewById<View>(R.id.shuffle_all).show(adapter.items.firstOrNull() is Track)
        Tab.entries.forEach { findViewById<View>(it.viewId).isSelected = it == tab }

        findViewById<View>(R.id.grant).show(!library.hasPermission())
        findViewById<TextView>(R.id.empty_text).setText(
            when {
                !library.hasPermission() -> R.string.empty_permission
                !library.loaded -> R.string.empty_loading
                query.isNotEmpty() -> R.string.empty_search
                else -> R.string.empty_library
            },
        )
    }

    private fun showPlayer() {
        val service = player.service
        val track = service?.current
        findViewById<View>(R.id.mini).show(track != null)
        adapter.playingId = track?.id
        if (service == null || track == null) return
        findViewById<TextView>(R.id.mini_title).text = track.title
        findViewById<TextView>(R.id.mini_artist).text = artistName(track.artist)
        sonora.covers.into(findViewById<ImageView>(R.id.mini_cover), track.albumId, CoverLoader.SMALL)
        findViewById<ImageButton>(R.id.mini_play).showPlayState(service.isPlaying)
    }

    private fun showSearch(visible: Boolean) {
        search.show(visible)
        if (visible) {
            search.requestFocus()
            getSystemService(InputMethodManager::class.java).showSoftInput(search, 0)
        } else {
            search.text.clear()
            hideKeyboard()
        }
    }

    private fun hideKeyboard() {
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(search.windowToken, 0)
    }

    private fun showMenu(anchor: View) {
        PopupMenu(this, anchor).apply {
            inflate(R.menu.main)
            menu.findItem(R.id.menu_home).isChecked = isHomeEnabled()
            setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    R.id.menu_home -> setHomeEnabled(!item.isChecked)
                    R.id.menu_settings -> openSettings(Intent(Settings.ACTION_SETTINGS))
                }
                true
            }
        }.show()
    }

    private val homeAlias get() = ComponentName(this, "app.sonora.player.HomeAlias")

    private fun isHomeEnabled() = packageManager.getComponentEnabledSetting(homeAlias) ==
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED

    private fun setHomeEnabled(enabled: Boolean) {
        val state = if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
        packageManager.setComponentEnabledSetting(homeAlias, state, PackageManager.DONT_KILL_APP)
        // Welche App Startbildschirm ist, darf nur der Mensch in den Einstellungen festlegen.
        if (enabled) openSettings(Intent(Settings.ACTION_HOME_SETTINGS))
    }

    private fun askPermissions() {
        val wanted = mutableListOf(MusicLibrary.PERMISSION)
        if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
        requestPermissions(wanted.toTypedArray(), 1)
    }

    /** Nach endgültigem Ablehnen zeigt Android keine Abfrage mehr, dann hilft nur die App-Info. */
    private fun grant() {
        if (shouldShowRequestPermissionRationale(MusicLibrary.PERMISSION)) askPermissions()
        else openSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    private fun openSettings(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.settings_missing, Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        const val KEY_TAB = "tab"
    }
}

fun View.show(visible: Boolean) {
    visibility = if (visible) View.VISIBLE else View.GONE
}

fun ImageButton.showPlayState(playing: Boolean) {
    setImageResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
    contentDescription = context.getString(if (playing) R.string.pause else R.string.play)
}
