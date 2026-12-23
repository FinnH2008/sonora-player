package app.sonora.player

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder

/** Verbindet eine sichtbare Activity mit dem [PlaybackService]. */
class PlayerConnection(private val activity: Activity, private val onChange: () -> Unit) : ServiceConnection {
    var service: PlaybackService? = null
        private set

    fun connect() {
        activity.bindService(Intent(activity, PlaybackService::class.java), this, Context.BIND_AUTO_CREATE)
    }

    fun disconnect() {
        service?.removeListener(onChange)
        service = null
        activity.unbindService(this)
    }

    override fun onServiceConnected(name: ComponentName, binder: IBinder) {
        service = (binder as PlaybackService.LocalBinder).service.also { it.addListener(onChange) }
        onChange()
    }

    override fun onServiceDisconnected(name: ComponentName) {
        service = null
    }
}
