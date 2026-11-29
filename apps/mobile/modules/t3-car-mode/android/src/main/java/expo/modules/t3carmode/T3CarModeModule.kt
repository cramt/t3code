package expo.modules.t3carmode

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class ConversationInput : Record {
  @Field val environmentId: String = ""

  @Field val threadId: String = ""

  @Field val title: String = ""

  /** Identifies the agent message, so posting the same one again only refreshes it. */
  @Field val messageKey: String = ""

  @Field val text: String = ""

  @Field val at: Double = 0.0

  @Field val openUrl: String? = null

  @Field val meLabel: String = ""

  @Field val replyLabel: String = ""

  @Field val markReadLabel: String = ""
}

class T3CarModeModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("T3CarMode")

    Events("onReply", "onRunningChange")

    OnCreate {
      CarModeInbox.onReply = { sendEvent("onReply", emptyMap<String, Any>()) }
      CarModeService.onRunningChange = { sendEvent("onRunningChange", mapOf("running" to it)) }
    }

    OnDestroy {
      CarModeInbox.onReply = null
      CarModeService.onRunningChange = null
    }

    Function("start") { title: String, text: String, stopLabel: String ->
      CarModeService.start(context, title, text, stopLabel)
    }

    Function("stop") { CarModeService.stop(context) }

    Function("isRunning") { CarModeService.running }

    Function("postConversation") { input: ConversationInput ->
      CarConversations.post(
        context,
        CarConversationUpdate(
          thread = CarThread(input.environmentId, input.threadId),
          title = input.title,
          message = CarMessage(input.messageKey, input.text, input.at.toLong(), mine = false),
          openUrl = input.openUrl,
          labels = CarLabels(input.meLabel, input.replyLabel, input.markReadLabel)
        )
      )
    }

    Function("cancelConversation") { environmentId: String, threadId: String ->
      CarConversations.cancel(context, CarThread(environmentId, threadId))
    }

    Function("drainReplies") {
      CarModeInbox.drain(context).map {
        mapOf("environmentId" to it.environmentId, "threadId" to it.threadId, "text" to it.text)
      }
    }
  }
}
