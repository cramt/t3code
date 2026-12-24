import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import type * as Atom from "effect/reactivity/Atom";
import Constants from "expo-constants";
import { getMessages, msg } from "gt-react-native";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import {
  environmentThreadDetails,
  environmentThreadShells,
  environmentThreads,
  threadEnvironment,
} from "../../state/threads";
import { carAttention, carMessageText, planCarReply, type CarReplyPlan } from "./carModeLogic";
import { carModeNative, type CarReply } from "./carModeNative";

const NO_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
// Opening a thread's detail over a slow mobile link; past this the car hears the short form.
const DETAIL_WAIT_MS = 8_000;
// A reply drained at a cold start waits for environments to reconnect and list the thread.
const THREAD_WAIT_MS = 60_000;

/** Resolves with the first non-null value `select` reads from `atom`, or null after `timeoutMs`. */
function waitFor<A, B>(
  atom: Atom.Atom<A>,
  select: (value: A) => B | null,
  timeoutMs: number,
): Promise<B | null> {
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = (value: B | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const listener = (value: A) => {
      const selected = select(value);
      if (selected !== null) finish(selected);
    };
    unsubscribe = appAtomRegistry.subscribe(atom, listener, { immediate: true });
    // The immediate call can settle before subscribe returns its unsubscribe.
    if (settled) unsubscribe();
  });
}

/** Loads a thread's pending approvals and questions, which its shell only counts. */
async function loadPendingRequests(ref: ScopedThreadRef): Promise<PendingThreadRequests | null> {
  const release = appAtomRegistry.mount(
    environmentThreads.stateAtom(ref.environmentId, ref.threadId),
  );
  try {
    return await waitFor(
      environmentThreadDetails.pendingRequestsAtom(ref),
      (value) => value,
      DETAIL_WAIT_MS,
    );
  } finally {
    release();
  }
}

const refOf = (shell: EnvironmentThreadShell): ScopedThreadRef => ({
  environmentId: shell.environmentId,
  threadId: shell.id,
});

function threadPath(shell: EnvironmentThreadShell): string {
  return `/threads/${encodeURIComponent(shell.environmentId)}/${encodeURIComponent(shell.id)}`;
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

async function announce(shell: EnvironmentThreadShell, key: string): Promise<void> {
  const attention = carAttention(shell);
  if (attention === null || attention.key !== key) return;
  const asksSomething = attention.kind === "approval" || attention.kind === "input";
  const requests = asksSomething ? await loadPendingRequests(refOf(shell)) : null;
  const m = await getMessages();
  carModeNative?.postConversation({
    environmentId: shell.environmentId,
    threadId: shell.id,
    title: shell.title.trim() || m(msg("Untitled thread")),
    messageKey: key,
    text: carMessageText(attention, shell, requests, m),
    at: Date.now(),
    openUrl: `${appScheme()}:/${threadPath(shell)}`,
    meLabel: m(msg("You")),
    replyLabel: m(msg("Reply")),
    markReadLabel: m(msg("Mark as read")),
  });
}

/**
 * Announces a thread when its attention key changes. A thread's first sighting is only
 * recorded, so what is already true when car mode starts, or when an environment
 * reconnects and lists its threads, stays quiet.
 */
function watchThreads(): () => void {
  const seen = new Map<string, string | null>();
  return appAtomRegistry.subscribe(
    environmentThreadShells.threadShellsAtom,
    (shells) => {
      for (const shell of shells) {
        const key = carAttention(shell)?.key ?? null;
        const threadKey = scopedThreadKey(shell.environmentId, shell.id);
        const known = seen.has(threadKey);
        const previous = seen.get(threadKey);
        seen.set(threadKey, key);
        if (!known || key === null || key === previous) continue;
        void announce(shell, key).catch((error: unknown) => {
          console.warn("[car-mode] failed to announce a thread", error);
        });
      }
    },
    { immediate: true },
  );
}

async function sendMessage(shell: EnvironmentThreadShell, text: string, steer: boolean) {
  const metadata = makeQueuedMessageMetadata();
  await enqueueThreadOutboxMessage({
    environmentId: shell.environmentId,
    threadId: shell.id,
    messageId: MessageId.make(metadata.messageId),
    commandId: CommandId.make(metadata.commandId),
    text,
    restoreToDraft: false,
    attachments: [],
    modelSelection: shell.modelSelection,
    runtimeMode: shell.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(steer ? { dispatchMode: "steer" as const } : {}),
    createdAt: metadata.createdAt,
  });
}

async function respondToApproval(
  shell: EnvironmentThreadShell,
  requestId: Extract<CarReplyPlan, { type: "approve" }>["requestId"],
  decision: "accept" | "decline",
  feedback?: string,
): Promise<boolean> {
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.respondToApproval,
    {
      environmentId: shell.environmentId,
      input: {
        threadId: shell.id,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    },
    { label: "car mode approval response" },
  );
  return result._tag === "Success";
}

async function deliver(reply: CarReply): Promise<void> {
  const shell = await waitFor(
    environmentThreadShells.threadShellsAtom,
    (shells) =>
      shells.find(
        (each) => each.environmentId === reply.environmentId && each.id === reply.threadId,
      ) ?? null,
    THREAD_WAIT_MS,
  );
  if (shell === null || !readEnvironmentScope(shell.environmentId, AuthOrchestrationOperateScope)) {
    console.warn("[car-mode] dropped a reply for a thread this device cannot write to");
    return;
  }
  const asked = shell.source.pendingRuntimeRequest;
  const requests =
    asked !== null && asked.kind !== "auth_refresh"
      ? ((await loadPendingRequests(refOf(shell))) ?? NO_REQUESTS)
      : NO_REQUESTS;
  const plan = planCarReply(reply.text, requests);
  switch (plan.type) {
    case "message":
      return sendMessage(shell, reply.text, false);
    case "approve":
      await respondToApproval(shell, plan.requestId, "accept");
      return;
    case "approval-feedback":
      await respondToApproval(shell, plan.requestId, "decline", reply.text);
      return;
    case "decline-then-message": {
      for (const requestId of plan.requestIds) {
        if (!(await respondToApproval(shell, requestId, "decline"))) return;
      }
      return sendMessage(shell, reply.text, true);
    }
    case "answer":
      await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.respondToUserInput,
        {
          environmentId: shell.environmentId,
          input: { threadId: shell.id, requestId: plan.requestId, answers: plan.answers },
        },
        { label: "car mode user input response" },
      );
  }
}

// One at a time and in order: two quick replies to one thread must not race each other.
let deliveries: Promise<void> = Promise.resolve();
function drainReplies(): void {
  for (const reply of carModeNative?.drainReplies() ?? []) {
    deliveries = deliveries
      .then(() => deliver(reply))
      .catch((error: unknown) => console.warn("[car-mode] failed to deliver a reply", error));
  }
}

export async function startCarMode(): Promise<void> {
  const m = await getMessages();
  carModeNative?.start(
    m(msg("Car mode is on")),
    m(msg`Agent updates are read out in ${{ product: "Android Auto" }}.`),
    m(msg("Stop")),
  );
}

export function stopCarMode(): void {
  carModeNative?.stop();
}

/** App-lifetime: replies are always delivered; threads are watched only while car mode runs. */
export function installCarMode(): () => void {
  const native = carModeNative;
  if (native === null) return () => {};
  let stopWatching: (() => void) | null = null;
  const sync = (running: boolean) => {
    if (running && stopWatching === null) stopWatching = watchThreads();
    if (!running && stopWatching !== null) {
      stopWatching();
      stopWatching = null;
    }
  };
  const replies = native.addListener("onReply", drainReplies);
  const running = native.addListener("onRunningChange", (event) => sync(event.running));
  sync(native.isRunning());
  drainReplies();
  return () => {
    replies.remove();
    running.remove();
    sync(false);
  };
}
