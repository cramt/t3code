import type { ScheduledTask } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { stallReason } from "./quota/quotaVerdict.ts";

/**
 * Why a gated scheduled task (FORK.md, "Quota-gated tasks", "Upstream-triggered tasks") must not
 * start now, or null. Held while the project has a live top-level thread, since a second run would
 * write into the same checkout, and while its last three runs all died at once. Read from the
 * threads, so it needs no record of which thread a task launched and survives restarts.
 */
export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return Effect.fn("ProjectHold.check")(function* (task: ScheduledTask) {
    const entries = yield* threads.listProjectThreads({
      projectId: task.projectId,
      includeSubagents: false,
    });
    if (entries.length === 0) return null;
    const snapshot = yield* threads.getShellSnapshot({
      location: "active",
      threadIds: entries.map((entry) => entry.id),
    });
    // The same liveness the thread list reports: a turn in flight, or awaited background work.
    const live = snapshot.threads.filter(
      (shell) =>
        shell.activityRunStatus != null ||
        (shell.status !== "failed" &&
          backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? [])),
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
