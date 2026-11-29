package expo.modules.t3carmode

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26, 33, 36], manifest = Config.NONE)
class CarConversationsTest {
  private lateinit var context: Application
  private lateinit var manager: NotificationManager
  private val thread = CarThread("environment", "thread")
  private val labels = CarLabels("You", "Reply", "Mark as read")

  @Before
  fun setUp() {
    context = RuntimeEnvironment.getApplication()
    manager = context.getSystemService(NotificationManager::class.java)
    CarConversations.cancelAll(context)
    CarModeInbox.drain(context)
  }

  private fun post(key: String, text: String) = CarConversations.post(
    context,
    CarConversationUpdate(
      thread,
      "Fix the login bug",
      CarMessage(key, text, 1_000L, mine = false),
      null,
      labels
    )
  )

  private fun posted(): Notification =
    manager.activeNotifications.single { it.tag == thread.tag }.notification

  private fun replyAction(notification: Notification) =
    requireNotNull(NotificationCompat.getAction(notification, 0))

  private fun messages(notification: Notification) =
    requireNotNull(
      NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
    )
      .messages

  @Test
  fun postsAMessagingStyleConversationAndroidAutoCanReadAndAnswer() {
    post("run-1", "Done. The login form now validates email addresses.")
    val notification = posted()

    val style =
      requireNotNull(
        NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
      )
    assertEquals("You", style.user.name)
    assertFalse(style.isGroupConversation)
    val message = style.messages.single()
    assertEquals("Done. The login form now validates email addresses.", message.text)
    assertEquals("Fix the login bug", message.person?.name)
    assertEquals(NotificationCompat.CATEGORY_MESSAGE, notification.category)

    val reply = replyAction(notification)
    assertEquals(NotificationCompat.Action.SEMANTIC_ACTION_REPLY, reply.semanticAction)
    assertFalse(reply.showsUserInterface)
    assertEquals(CarConversations.REPLY_KEY, reply.remoteInputs!!.single().resultKey)

    val markRead = NotificationCompat.getInvisibleActions(notification).single()
    assertEquals(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ, markRead.semanticAction)
    assertFalse(markRead.showsUserInterface)
  }

  @Test
  fun repostingTheSameMessageUpdatesInPlaceAndANewOneAppends() {
    post("run-1", "First answer")
    post("run-1", "First answer")
    assertEquals(1, manager.activeNotifications.size)
    assertEquals(1, messages(posted()).size)

    post("run-2", "Second answer")
    assertEquals(1, manager.activeNotifications.size)
    assertEquals(
      listOf("First answer", "Second answer"),
      messages(posted()).map {
        it.text.toString()
      }
    )
  }

  @Test
  fun trimsLongAgentTextForReadingAloud() {
    post("run-1", "word ".repeat(400))
    val text = messages(posted()).single().text.toString()
    assertTrue(text.length <= CarConversations.MAX_MESSAGE_CHARS)
    assertTrue(text.endsWith("…"))
  }

  @Test
  fun aSpokenReplyGoesToTheInboxAndShowsInTheConversation() {
    post("run-1", "Should I push?")
    var signalled = 0
    CarModeInbox.onReply = { signalled++ }
    try {
      val reply = replyAction(posted())
      val fired = shadowOf(reply.actionIntent).savedIntent
      val results = Bundle().apply {
        putCharSequence(CarConversations.REPLY_KEY, "  yes, push it  ")
      }
      RemoteInput.addResultsToIntent(reply.remoteInputs!!, fired, results)

      CarModeReceiver().onReceive(context, fired)

      assertEquals(1, signalled)
      assertEquals(
        listOf(CarReply("environment", "thread", "yes, push it")),
        CarModeInbox.drain(context)
      )
      assertTrue(CarModeInbox.drain(context).isEmpty())
      val shown = messages(posted())
      assertEquals("yes, push it", shown.last().text)
      assertEquals("You", shown.last().person?.name)
    } finally {
      CarModeInbox.onReply = null
    }
  }

  @Test
  fun anEmptyReplyIsDropped() {
    post("run-1", "Should I push?")
    val fired = shadowOf(replyAction(posted()).actionIntent).savedIntent
    CarModeReceiver().onReceive(context, fired)
    assertTrue(CarModeInbox.drain(context).isEmpty())
  }

  @Test
  fun repliesPersistWhenNoRuntimeIsListening() {
    CarModeInbox.push(context, CarReply("environment", "thread", "first"))
    CarModeInbox.push(context, CarReply("environment", "other", "second"))
    assertEquals(listOf("first", "second"), CarModeInbox.drain(context).map { it.text })
  }

  @Test
  fun markAsReadClearsTheConversation() {
    post("run-1", "Done")
    val markRead = NotificationCompat.getInvisibleActions(posted()).single()
    CarModeReceiver().onReceive(context, shadowOf(markRead.actionIntent).savedIntent)
    assertTrue(manager.activeNotifications.isEmpty())
    assertNull(CarModeInbox.drain(context).firstOrNull())
  }

  @Test
  fun eachThreadGetsItsOwnReplyIntent() {
    post("run-1", "Done")
    CarConversations.post(
      context,
      CarConversationUpdate(
        CarThread("environment", "other"),
        "Other thread",
        CarMessage("run-9", "Also done", 1_000L, mine = false),
        null,
        labels
      )
    )
    val intents: List<Intent> = manager.activeNotifications.map {
      shadowOf(replyAction(it.notification).actionIntent).savedIntent
    }
    assertEquals(
      setOf("thread", "other"),
      intents.map { it.getStringExtra(CarConversations.EXTRA_THREAD_ID) }.toSet()
    )
    assertNotNull(intents.first().data)
  }
}
