import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";

const SETTLED: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

type Run = { readonly runId: RunId; readonly status: OrchestrationV2RunStatus };

/**
 * Picks the runs whose reply is read aloud: each run at most once, only runs that finish while
 * the thread is open (never the reply already there when it opened), and only completed ones.
 * A run that settles while auto-speak is off is consumed, so turning it on later stays quiet.
 */
export function createSpokenRunTracker() {
  const handled = new Set<RunId>();
  let seeded = false;
  return (run: Run | null, autoSpeak: boolean): RunId | null => {
    if (!seeded) {
      seeded = true;
      if (run && SETTLED.has(run.status)) handled.add(run.runId);
      return null;
    }
    if (!run || !SETTLED.has(run.status) || handled.has(run.runId)) return null;
    handled.add(run.runId);
    return autoSpeak && run.status === "completed" ? run.runId : null;
  };
}

type Message = {
  readonly id: MessageId;
  readonly role: string;
  readonly runId?: RunId | null | undefined;
  readonly text: string;
  readonly streaming?: boolean | undefined;
};

/** The run's final assistant message; earlier ones are narration ("Let me check the tests"). */
export function finalReply<M extends Message>(messages: ReadonlyArray<M>, runId: RunId): M | null {
  return (
    messages.findLast((message) => message.role === "assistant" && message.runId === runId) ?? null
  );
}
