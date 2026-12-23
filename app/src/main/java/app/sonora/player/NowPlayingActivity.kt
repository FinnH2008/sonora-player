package app.sonora.player

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.SeekBar
import android.widget.TextView

class NowPlayingActivity : Activity() {
    private val player = PlayerConnection(this, ::showState)
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var seek: SeekBar
    private var dragging = false

    /** Läuft nur, solange der Bildschirm sichtbar ist und Musik spielt. */
    private val tick = object : Runnable {
        override fun run() {
            showPosition()
            if (player.service?.isPlaying == true) handler.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_now_playing)
        seek = findViewById(R.id.seek)
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {
                if (fromUser) findViewById<TextView>(R.id.elapsed).text = formatTime(progress.toLong())
            }
            override fun onStartTrackingTouch(bar: SeekBar) { dragging = true }
            override fun onStopTrackingTouch(bar: SeekBar) {
                dragging = false
                player.service?.seekTo(bar.progress)
            }
        })
        findViewById<View>(R.id.close).setOnClickListener { finish() }
        findViewById<View>(R.id.play).setOnClickListener { player.service?.toggle() }
        findViewById<View>(R.id.next).setOnClickListener { player.service?.next() }
        findViewById<View>(R.id.previous).setOnClickListener { player.service?.previous() }
        findViewById<View>(R.id.shuffle).setOnClickListener { player.service?.toggleShuffle() }
        findViewById<View>(R.id.repeat).setOnClickListener { player.service?.cycleRepeat() }
    }

    override fun onStart() {
        super.onStart()
        player.connect()
    }

    override fun onStop() {
        handler.removeCallbacks(tick)
        player.disconnect()
        super.onStop()
    }

    private fun showState() {
        val service = player.service ?: return
        val track = service.current ?: return
        findViewById<TextView>(R.id.track_title).text = track.title
        findViewById<TextView>(R.id.track_artist).text =
            listOf(artistName(track.artist), track.album).filter { it.isNotEmpty() }.joinToString(" · ")
        findViewById<TextView>(R.id.total).text = formatTime(track.durationMs)
        sonora.covers.into(findViewById<ImageView>(R.id.cover), track.albumId, CoverLoader.LARGE)
        findViewById<ImageButton>(R.id.play).showPlayState(service.isPlaying)

        findViewById<ImageButton>(R.id.shuffle).apply {
            isSelected = service.shuffle
            contentDescription = getString(if (service.shuffle) R.string.shuffle_on else R.string.shuffle_off)
        }
        findViewById<ImageButton>(R.id.repeat).apply {
            isSelected = service.repeat != RepeatMode.OFF
            setImageResource(if (service.repeat == RepeatMode.ONE) R.drawable.ic_repeat_one else R.drawable.ic_repeat)
            contentDescription = getString(
                when (service.repeat) {
                    RepeatMode.OFF -> R.string.repeat_off
                    RepeatMode.ALL -> R.string.repeat_all
                    RepeatMode.ONE -> R.string.repeat_one
                },
            )
        }
        if (!dragging) seek.max = track.durationMs.toInt()
        handler.removeCallbacks(tick)
        tick.run()
    }

    private fun showPosition() {
        val position = player.service?.positionMs ?: return
        if (dragging) return
        seek.progress = position
        findViewById<TextView>(R.id.elapsed).text = formatTime(position.toLong())
    }
}
