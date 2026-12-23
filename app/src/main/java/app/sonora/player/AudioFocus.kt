package app.sonora.player

import android.content.Context
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build

class AudioFocus(context: Context, private val listener: AudioManager.OnAudioFocusChangeListener) {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val request =
        if (Build.VERSION.SDK_INT >= 26) {
            AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(GaplessPlayer.ATTRIBUTES)
                .setOnAudioFocusChangeListener(listener)
                .build()
        } else {
            null
        }

    @Suppress("DEPRECATION")
    fun request(): Boolean {
        val result = if (Build.VERSION.SDK_INT >= 26 && request != null) {
            manager.requestAudioFocus(request)
        } else {
            manager.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    @Suppress("DEPRECATION")
    fun abandon() {
        if (Build.VERSION.SDK_INT >= 26 && request != null) {
            manager.abandonAudioFocusRequest(request)
        } else {
            manager.abandonAudioFocus(listener)
        }
    }
}
