import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { restartReason, stallReason } from "./quota/quotaVerdict.ts";

/**
 * Why a gated scheduled task (FORK.md, "Quota-gated tasks") must not start now, or null: a live
 * top-level thread in the project, a server that just restarted, or three runs that died at once.
 */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const serverStartedAtMs = yield* Clock.currentTimeMillis;
  return Effect.fn("ProjectHold.check")(function* (task: ScheduledTask) {
    const restart = restartReason(serverStartedAtMs, yield* Clock.currentTimeMillis);
    if (restart !== null) return restart;
    const entries = yield* threads.listProjectThreads({
      projectId: task.projectId,
      includeSubagents: false,
    });
    if (entries.length === 0) return null;
    const snapshot = yield* threads.getShellSnapshot({
      location: "active",
      threadIds: entries.map((entry) => entry.id),
    });
    // A turn in flight, or any background work, awaited or not. The thread list counts unawaited
    // commands as idle, since they are often a dev server, but a run's unawaited build or replay
    // wakes it when it ends: chancellor batch 62 started while batch 61's turn had ended on two
    // such replays, and killed them as orphans (2026-12-05).
    const live = snapshot.threads.filter(
      (shell) =>
        shell.activityRunStatus != null ||
        (shell.status !== "failed" && (shell.pendingBackgroundTasks ?? []).length > 0),
    );
    if (live.length > 0) {
      return `the project has a live thread (${live.map((shell) => shell.title).join(", ")})`;
    }
    const nowMs = yield* Clock.currentTimeMillis;
    return stallReason(
      snapshot.threads.map((shell) => DateTime.toEpochMillis(shell.createdAt)),
      nowMs,
    );
  });
});
