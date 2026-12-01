// @effect-diagnostics nodeBuiltinImport:off
// Effect's FileSystem has no statfs, which the free-space check needs.
import type { ScheduledTask } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../../usage/UsageLimitSources.ts";
import { type QuotaAccount, quotaVerdict, stallReason } from "./quotaVerdict.ts";

class FreeSpaceError extends Schema.TaggedError<FreeSpaceError>()("FreeSpaceError", {
  path: Schema.String,
  cause: Schema.Defect(),
}) {}

export interface QuotaDecision {
  readonly go: boolean;
  readonly reason: string;
}

/**
 * Decides whether a `quota` scheduled task runs now (FORK.md, "Quota-gated tasks"). A run is held
 * while its project has a live top-level thread (a run takes hours, and a second one would write
 * into the same checkout), while its last three runs all died at once, while a disk it writes to
 * is short of `minFreeGiB`, and while the quota it would spend isn't ahead of pace.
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
  const projects = yield* ProjectService.ProjectService;
  const config = yield* ServerConfig.ServerConfig;

  // A run on a full disk dies mid-turn, with every shell call failing.
  const diskHold = Effect.fn("QuotaGate.diskHold")(function* (
    task: ScheduledTask,
    minFreeGiB: number,
  ) {
    const project = yield* projects.getById(task.projectId);
    const paths = [
      ...(Option.isSome(project) ? [project.value.workspaceRoot] : []),
      NodeOS.tmpdir(),
      config.baseDir,
    ];
    for (const path of paths) {
      const stats = yield* Effect.tryPromise({
        try: () => NodeFSP.statfs(path),
        catch: (cause) => new FreeSpaceError({ path, cause }),
      });
      const freeGiB = (stats.bavail * stats.bsize) / 1024 ** 3;
      if (freeGiB < minFreeGiB) {
        return `${freeGiB.toFixed(1)} GiB free on ${path} (want ${minFreeGiB})`;
      }
    }
    return null;
  });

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
    if (schedule.minFreeGiB !== undefined) {
      const disk = yield* diskHold(task, schedule.minFreeGiB).pipe(
        Effect.catch((cause) => Effect.succeed(`could not check free space (${String(cause)})`)),
      );
      if (disk !== null) return { go: false, reason: disk };
    }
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
