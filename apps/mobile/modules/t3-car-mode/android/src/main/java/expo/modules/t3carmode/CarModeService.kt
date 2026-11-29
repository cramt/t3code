package expo.modules.t3carmode

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Does no work of its own. Being a foreground service keeps the process, and with it the JS
 * runtime and its server connections, alive while the phone sits in the car with the app closed.
 */
class CarModeService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }
    CarConversations.channels(this)
    val stop = PendingIntent.getService(
      this,
      0,
      Intent(this, CarModeService::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.car_mode_mark)
      .setContentTitle(intent?.getStringExtra(EXTRA_TITLE))
      .setContentText(intent?.getStringExtra(EXTRA_TEXT))
      .setOngoing(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setContentIntent(open)
      .addAction(R.drawable.car_mode_mark, intent?.getStringExtra(EXTRA_STOP), stop)
      .build()
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else {
      0
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
    setRunning(true)
    // Not sticky: restarted without the app's JS runtime, the service would hold nothing open.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    setRunning(false)
    CarConversations.cancelAll(this)
    super.onDestroy()
  }

  companion object {
    const val CHANNEL = "car-mode"
    private const val NOTIFICATION_ID = 74001
    private const val ACTION_STOP = "expo.modules.t3carmode.STOP"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_TEXT = "text"
    private const val EXTRA_STOP = "stop"

    @Volatile var running = false
      private set

    @Volatile var onRunningChange: ((Boolean) -> Unit)? = null

    private fun setRunning(value: Boolean) {
      running = value
      onRunningChange?.invoke(value)
    }

    /** Must be called while the app is in the foreground; Android blocks background starts. */
    fun start(context: Context, title: String, text: String, stopLabel: String) {
      ContextCompat.startForegroundService(
        context,
        Intent(context, CarModeService::class.java)
          .putExtra(EXTRA_TITLE, title)
          .putExtra(EXTRA_TEXT, text)
          .putExtra(EXTRA_STOP, stopLabel)
      )
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CarModeService::class.java))
    }
  }
}
