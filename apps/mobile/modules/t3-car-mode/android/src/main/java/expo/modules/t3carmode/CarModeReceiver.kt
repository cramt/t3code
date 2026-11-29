package expo.modules.t3carmode

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject

data class CarReply(val environmentId: String, val threadId: String, val text: String)

/**
 * Replies wait here until JS sends them. Every reply is written first, so one that arrives
 * while JS is starting, reloading or gone is sent on the next drain instead of being lost.
 */
object CarModeInbox {
  private const val STORE = "t3-car-mode-inbox"
  private const val KEY = "replies"

  /** Set while a JS runtime is listening; it drains on this signal. */
  @Volatile var onReply: (() -> Unit)? = null

  fun push(context: Context, reply: CarReply) {
    synchronized(this) {
      val replies = read(context)
      replies.put(
        JSONObject().put("environmentId", reply.environmentId).put("threadId", reply.threadId)
          .put("text", reply.text)
      )
      prefs(context).edit().putString(KEY, replies.toString()).commit()
    }
    onReply?.invoke()
  }

  @Synchronized
  fun drain(context: Context): List<CarReply> {
    val replies = read(context)
    prefs(context).edit().remove(KEY).commit()
    return (0 until replies.length()).map { index ->
      val reply = replies.getJSONObject(index)
      CarReply(
        reply.getString("environmentId"),
        reply.getString("threadId"),
        reply.getString("text")
      )
    }
  }

  private fun read(context: Context) =
    prefs(context).getString(KEY, null)?.let(::JSONArray) ?: JSONArray()

  private fun prefs(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
}

class CarModeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val environmentId = intent.getStringExtra(CarConversations.EXTRA_ENVIRONMENT_ID)
    val threadId = intent.getStringExtra(CarConversations.EXTRA_THREAD_ID)
    if (environmentId == null || threadId == null) return
    val thread = CarThread(environmentId, threadId)
    when (intent.action) {
      CarConversations.ACTION_REPLY -> spokenReply(intent)?.let {
        CarModeInbox.push(context, CarReply(environmentId, threadId, it))
        CarConversations.appendReply(context, thread, it)
      }
      CarConversations.ACTION_MARK_READ -> CarConversations.cancel(context, thread)
    }
  }

  private fun spokenReply(intent: Intent): String? = RemoteInput.getResultsFromIntent(intent)
    ?.getCharSequence(CarConversations.REPLY_KEY)?.toString()?.trim()?.takeIf { it.isNotEmpty() }
}
