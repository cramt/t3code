import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type {
  PendingThreadRequests,
  ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { isListedThreadLineage, type RuntimeRequestId } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

/** Why a thread wants the driver; `key` changes once per occasion, so each is announced once. */
export type CarAttention =
  | { readonly kind: "finished" | "failed"; readonly key: string }
  | { readonly kind: "approval" | "input"; readonly key: string };

export function carAttention(shell: EnvironmentThreadShell): CarAttention | null {
  // Subagents and side chats roll up into their listed parent, which is announced instead.
  if (shell.archivedAt !== null || shell.deletedAt !== null) return null;
  if (!isListedThreadLineage(shell.lineage)) return null;
  const request = shell.source.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") {
    return {
      kind: request.kind === "user_input" ? "input" : "approval",
      key: `request:${request.id}`,
    };
  }
  const run = shell.latestRun;
  if (run === null || threadRuntimeIsActive(shell.runtime)) return null;
  // A progress wake (a Monitor line) is not the agent finishing what it was asked.
  if (shell.source.latestRunBackgroundWake === true) return null;
  if (run.status === "completed") return { kind: "finished", key: `run:${run.runId}` };
  if (run.status === "failed") return { kind: "failed", key: `run:${run.runId}` };
  return null;
}

// Long enough for a real answer, short enough that the car doesn't read for minutes.
export const SPOKEN_TEXT_LIMIT = 500;

/** Markdown read aloud is noise: drop code, link targets and formatting marks. */
export function speakableText(markdown: string, limit = SPOKEN_TEXT_LIMIT): string {
  const text = markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(\S(?:[\s\S]*?\S)?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return sentenceEnd > limit / 2 ? cut.slice(0, sentenceEnd + 1) : `${cut.trimEnd()}…`;
}

function latestAgentText(shell: EnvironmentThreadShell): string {
  const message = shell.source.latestVisibleMessage;
  return message?.role === "assistant" ? speakableText(message.text) : "";
}

function spokenQuestion(question: ThreadUserInputQuestion, resolve: typeof m): string {
  const options = question.options.map((option) => option.label);
  return options.length === 0
    ? question.question
    : resolve(
        msg("{question} Options: {options}.", {
          question: question.question,
          options: options.join(", "),
        }),
      );
}

/** What the car reads for an announcement. `requests` is null until the thread's detail loads. */
export function carMessageText(
  attention: CarAttention,
  shell: EnvironmentThreadShell,
  requests: PendingThreadRequests | null,
  resolve: typeof m = m,
): string {
  const agentText = latestAgentText(shell);
  switch (attention.kind) {
    case "finished":
      return agentText || resolve(msg("Finished."));
    case "failed": {
      const error = shell.runtime?.lastError;
      return error
        ? resolve(msg("The turn failed: {error}", { error: speakableText(error, 200) }))
        : resolve(msg("The turn failed."));
    }
    case "approval": {
      const detail = requests?.approvals[0]?.detail;
      const ask = detail
        ? resolve(msg("Needs approval: {detail}", { detail: speakableText(detail, 200) }))
        : resolve(msg("Needs your approval."));
      return `${ask} ${resolve(msg("Say yes to approve, or say what to do instead."))}`;
    }
    case "input": {
      const questions = requests?.userInputs[0]?.questions ?? [];
      const asked = questions.map((question) => spokenQuestion(question, resolve)).join(" ");
      return asked || agentText || resolve(msg("Has a question for you."));
    }
  }
}

export type CarReplyPlan =
  | { readonly type: "message" }
  | { readonly type: "approve"; readonly requestId: RuntimeRequestId }
  | { readonly type: "approval-feedback"; readonly requestId: RuntimeRequestId }
  | { readonly type: "decline-then-message"; readonly requestIds: ReadonlyArray<RuntimeRequestId> }
  | {
      readonly type: "answer";
      readonly requestId: RuntimeRequestId;
      readonly answers: Record<string, PendingUserInputAnswer>;
    };

// Dictation output, so it is the spoken words in English; see FORK.md for other languages.
const APPROVAL_WORDS =
  /^(yes|yeah|yep|yup|sure|ok|okay|approve|approved|go ahead|go for it|do it|accept|allow)\b[\s.!]*$/i;

function normalized(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "");
}

/** Maps a spoken reply onto what the thread is waiting for, the way the composer would. */
export function planCarReply(text: string, requests: PendingThreadRequests): CarReplyPlan {
  const live = requests.approvals.filter((approval) => approval.responseCapability === "live");
  const approval = live[0];
  if (approval !== undefined) {
    if (APPROVAL_WORDS.test(text.trim())) return { type: "approve", requestId: approval.requestId };
    return approval.supportsFeedback
      ? { type: "approval-feedback", requestId: approval.requestId }
      : { type: "decline-then-message", requestIds: live.map((each) => each.requestId) };
  }
  const input = requests.userInputs[0];
  const question = input?.questions.length === 1 ? input.questions[0] : undefined;
  if (
    input !== undefined &&
    question !== undefined &&
    input.responseCapability !== "not_resumable"
  ) {
    const option = question.options.find((each) => normalized(each.label) === normalized(text));
    const answers = buildPendingUserInputAnswers([question], {
      [question.id]: option
        ? { selectedOptionValues: [option.value ?? option.label] }
        : { customAnswer: text },
    });
    if (answers !== null) return { type: "answer", requestId: input.requestId, answers };
  }
  return { type: "message" };
}
