package expo.modules.t3carmode

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject

/** One thread as a chat: the agent's messages and the user's replies, newest last. */
data class CarThread(val environmentId: String, val threadId: String) {
  val tag get() = "$TAG_PREFIX$environmentId/$threadId"

  // Distinct data per thread keeps one thread's PendingIntent from replacing another's extras.
  fun uri(action: String): Uri = Uri.Builder().scheme("t3carmode").authority(action)
    .appendPath(environmentId).appendPath(threadId).build()

  companion object {
    const val TAG_PREFIX = "t3-car-mode:"
  }
}

data class CarMessage(val key: String, val text: String, val at: Long, val mine: Boolean)

/** Copy the native side cannot translate itself; JS passes it in the user's language. */
data class CarLabels(val me: String, val reply: String, val markRead: String)

data class CarConversationUpdate(
  val thread: CarThread,
  val title: String,
  val message: CarMessage,
  val openUrl: String?,
  val labels: CarLabels
)

/**
 * Posts each thread as a MessagingStyle notification with Reply and Mark-as-read actions,
 * the shape Android Auto's messaging category reads aloud and answers by voice.
 */
object CarConversations {
  const val CHANNEL = "car-conversations"
  const val REPLY_KEY = "t3_car_reply"
  const val ACTION_REPLY = "expo.modules.t3carmode.REPLY"
  const val ACTION_MARK_READ = "expo.modules.t3carmode.MARK_READ"
  const val EXTRA_ENVIRONMENT_ID = "environmentId"
  const val EXTRA_THREAD_ID = "threadId"

  // A voice reads the message aloud; past this it is a monologue nobody wants while driving.
  const val MAX_MESSAGE_CHARS = 600
  private const val MAX_HISTORY = 6
  private const val NOTIFICATION_ID = 0
  private const val STORE = "t3-car-mode-conversations"

  @Synchronized
  fun post(context: Context, update: CarConversationUpdate) {
    val history = read(context, update.thread)?.messages.orEmpty()
    val message = update.message.capped()
    // The same occasion posted again (its detail loaded late, say) is corrected, not repeated.
    val alreadyShown = history.any { it.key == message.key }
    val messages = if (alreadyShown) {
      history.map { if (it.key == message.key) message else it }
    } else {
      (history + message).takeLast(MAX_HISTORY)
    }
    val conversation = Conversation(update.title, update.openUrl, update.labels, messages)
    write(context, update.thread, conversation)
    notify(context, update.thread, conversation, alert = !alreadyShown)
  }

  /** Shows the user's reply in the chat, which is how Android Auto confirms it was sent. */
  @Synchronized
  fun appendReply(
    context: Context,
    thread: CarThread,
    text: String,
    at: Long = System.currentTimeMillis()
  ) {
    val stored = read(context, thread) ?: return
    val reply = CarMessage("reply:$at", text, at, mine = true).capped()
    val conversation = stored.copy(messages = (stored.messages + reply).takeLast(MAX_HISTORY))
    write(context, thread, conversation)
    notify(context, thread, conversation, alert = false)
  }

  @Synchronized
  fun cancel(context: Context, thread: CarThread) {
    manager(context).cancel(thread.tag, NOTIFICATION_ID)
    prefs(context).edit().remove(thread.tag).apply()
  }

  @Synchronized
  fun cancelAll(context: Context) {
    val manager = manager(context)
    manager.activeNotifications.filter { it.tag?.startsWith(CarThread.TAG_PREFIX) == true }
      .forEach { manager.cancel(it.tag, it.id) }
    prefs(context).edit().clear().apply()
  }

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager(context).createNotificationChannels(
        listOf(
          NotificationChannel(CHANNEL, "Car conversations", NotificationManager.IMPORTANCE_HIGH),
          NotificationChannel(
            CarModeService.CHANNEL,
            "Car mode",
            NotificationManager.IMPORTANCE_LOW
          )
        )
      )
    }
  }

  private fun notify(
    context: Context,
    thread: CarThread,
    conversation: Conversation,
    alert: Boolean
  ) {
    channels(context)
    manager(
      context
    ).notify(thread.tag, NOTIFICATION_ID, build(context, thread, conversation, alert))
  }

  private fun build(
    context: Context,
    thread: CarThread,
    conversation: Conversation,
    alert: Boolean
  ): android.app.Notification {
    val me = Person.Builder().setName(conversation.labels.me).setKey("me").build()
    val agent = Person.Builder().setName(conversation.title).setKey("agent:${thread.tag}").build()
    val style = NotificationCompat.MessagingStyle(me).setGroupConversation(false)
    conversation.messages.forEach { style.addMessage(it.text, it.at, if (it.mine) me else agent) }

    val remoteInput = RemoteInput.Builder(REPLY_KEY).setLabel(conversation.labels.reply).build()
    val reply = NotificationCompat.Action.Builder(
      R.drawable.car_mode_mark,
      conversation.labels.reply,
      broadcast(context, thread, ACTION_REPLY, mutable = true)
    )
      .addRemoteInput(remoteInput)
      .setAllowGeneratedReplies(true)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setShowsUserInterface(false)
      .build()
    val markRead = NotificationCompat.Action.Builder(
      R.drawable.car_mode_mark,
      conversation.labels.markRead,
      broadcast(context, thread, ACTION_MARK_READ, mutable = false)
    )
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
      .setShowsUserInterface(false)
      .build()

    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.car_mode_mark)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setOnlyAlertOnce(!alert)
      .setSilent(!alert)
      .addAction(reply)
      // Android Auto finds Mark as read here; the phone shade stays at one button.
      .addInvisibleAction(markRead)
      .setDeleteIntent(broadcast(context, thread, ACTION_MARK_READ, mutable = false))
    openIntent(context, thread, conversation.openUrl)?.let {
      builder.setContentIntent(it).setAutoCancel(true)
    }
    return builder.build()
  }

  private fun broadcast(
    context: Context,
    thread: CarThread,
    action: String,
    mutable: Boolean
  ): PendingIntent {
    val intent = Intent(context, CarModeReceiver::class.java)
      .setAction(action)
      .setData(thread.uri(action))
      .putExtra(EXTRA_ENVIRONMENT_ID, thread.environmentId)
      .putExtra(EXTRA_THREAD_ID, thread.threadId)
    // RemoteInput writes the spoken reply into the fired intent, which needs a mutable one.
    val mutability = if (mutable && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      PendingIntent.FLAG_MUTABLE
    } else {
      PendingIntent.FLAG_IMMUTABLE
    }
    return PendingIntent.getBroadcast(
      context,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or mutability
    )
  }

  // Same shape as the agent alerts' tap target, which the app's link handling already routes.
  private fun openIntent(context: Context, thread: CarThread, url: String?): PendingIntent? {
    val intent =
      context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    if (url != null) intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse(url))
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      thread.tag.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun CarMessage.capped() = if (text.length <= MAX_MESSAGE_CHARS) {
    this
  } else {
    copy(text = text.take(MAX_MESSAGE_CHARS - 1).trimEnd() + "…")
  }

  private data class Conversation(
    val title: String,
    val openUrl: String?,
    val labels: CarLabels,
    val messages: List<CarMessage>
  )

  private fun prefs(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  private fun read(context: Context, thread: CarThread): Conversation? {
    val json = prefs(context).getString(thread.tag, null)?.let(::JSONObject) ?: return null
    val labels = json.getJSONObject("labels")
    val messages = json.getJSONArray("messages")
    return Conversation(
      title = json.getString("title"),
      openUrl = json.optString("openUrl").ifEmpty { null },
      labels = CarLabels(
        labels.getString("me"),
        labels.getString("reply"),
        labels.getString("markRead")
      ),
      messages = (0 until messages.length()).map { index ->
        val message = messages.getJSONObject(index)
        CarMessage(
          message.getString("key"),
          message.getString("text"),
          message.getLong("at"),
          message.getBoolean("mine")
        )
      }
    )
  }

  private fun write(context: Context, thread: CarThread, conversation: Conversation) {
    val json = JSONObject()
      .put("title", conversation.title)
      .put("openUrl", conversation.openUrl ?: "")
      .put(
        "labels",
        JSONObject().put("me", conversation.labels.me).put("reply", conversation.labels.reply)
          .put("markRead", conversation.labels.markRead)
      )
      .put(
        "messages",
        JSONArray(
          conversation.messages.map {
            JSONObject().put(
              "key",
              it.key
            ).put("text", it.text).put("at", it.at).put("mine", it.mine)
          }
        )
      )
    prefs(context).edit().putString(thread.tag, json.toString()).apply()
  }
}
