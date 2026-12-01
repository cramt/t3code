import type { ScheduledTask } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../../usage/UsageLimitSources.ts";
import { type QuotaAccount, quotaVerdict, stallReason } from "./quotaVerdict.ts";

export interface QuotaDecision {
  readonly go: boolean;
  readonly reason: string;
}

/**
 * Decides whether a `quota` scheduled task runs now (FORK.md, "Quota-gated tasks"). A run is held
 * while its project has a live top-level thread (a run takes hours, and a second one would write
 * into the same checkout), while its last three runs all died at once, and while the quota it
 * would spend isn't ahead of pace.
 */
export class QuotaGate extends Context.Service<
  QuotaGate,
  {
    readonly decide: (task: ScheduledTask) => Effect.Effect<QuotaDecision>;
  }
>()("t3/fork/quota/QuotaGate") {}

const make = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const sources = yield* UsageLimitSources.UsageLimitSources;
  const threads = yield* ThreadManagementService.ThreadManagementService;

  const projectHold = Effect.fn("QuotaGate.projectHold")(function* (task: ScheduledTask) {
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

  /**
   * The accounts a run of this task would spend: a usage hub's accounts for the task's provider
   * driver when there is a hub, else the provider instance's own login. Background polling only
   * runs while a client is connected, so both are refreshed first: an unattended server has
   * nothing newer otherwise.
   */
  const accountsFor = Effect.fn("QuotaGate.accountsFor")(function* (task: ScheduledTask) {
    const instanceId = task.modelSelection.instanceId;
    yield* Effect.all([sources.refresh, providers.refreshUsageLimits(instanceId)], {
      concurrency: "unbounded",
      discard: true,
    });
    const provider = (yield* providers.getProviders).find(
      (candidate) => candidate.instanceId === instanceId,
    );
    if (provider === undefined) return [];
    const hubAccounts: ReadonlyArray<QuotaAccount> = (yield* sources.current).flatMap((source) =>
      source.accounts.flatMap((account) =>
        account.driver === provider.driver && account.usageLimits.unavailable === undefined
          ? [{ label: account.email ?? account.id, windows: account.usageLimits.windows }]
          : [],
      ),
    );
    if (hubAccounts.length > 0) return hubAccounts;
    const own = provider.usageLimits;
    return own === undefined || own.unavailable !== undefined
      ? []
      : [{ label: provider.auth?.email ?? String(instanceId), windows: own.windows }];
  });

  const decide = Effect.fn("QuotaGate.decide")(function* (task: ScheduledTask) {
    const schedule = task.schedule;
    if (schedule.type !== "quota") return { go: true, reason: "not quota-gated" };
    const hold = yield* projectHold(task).pipe(
      Effect.catch((cause) =>
        Effect.succeed(`could not list the project's threads (${String(cause)})`),
      ),
    );
    if (hold !== null) return { go: false, reason: hold };
    const accounts = yield* accountsFor(task);
    const verdict = quotaVerdict(accounts, schedule, yield* Clock.currentTimeMillis);
    return { go: verdict.go, reason: verdict.reason };
  });

  return QuotaGate.of({
    decide: Effect.fn("QuotaGate.decideLogged")(function* (task: ScheduledTask) {
      const decision = yield* decide(task);
      yield* Effect.logInfo("Quota gate", {
        taskId: task.id,
        go: decision.go,
        reason: decision.reason,
      });
      return decision;
    }),
  });
});

export const layer = Layer.effect(QuotaGate, make);
