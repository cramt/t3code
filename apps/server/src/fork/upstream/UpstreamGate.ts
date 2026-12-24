import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as ProjectHold from "../projectHold.ts";
import { cooldownReason } from "../quota/quotaVerdict.ts";
import { parseRemoteRef, upstreamVerdict } from "./upstreamVerdict.ts";

export interface UpstreamDecision {
  readonly go: boolean;
  readonly reason: string;
}

/**
 * Decides whether an `upstream` scheduled task runs now (FORK.md, "Upstream-triggered tasks"):
 * fetches just the two branches in the project's checkout and runs once per upstream head the base
 * lacks, held like a quota task while the project has a live thread. The head a run started for is
 * kept in the state dir, one file per task, so a restart doesn't fire again on it.
 */
export class UpstreamGate extends Context.Service<
  UpstreamGate,
  {
    readonly decide: (task: ScheduledTask) => Effect.Effect<UpstreamDecision>;
  }
>()("t3/fork/upstream/UpstreamGate") {}

const FETCH_TIMEOUT_MS = 120_000;

const make = Effect.gen(function* () {
  const projectHold = yield* ProjectHold.make;
  const projects = yield* ProjectService.ProjectService;
  const vcs = yield* VcsProcess.VcsProcess;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const firedPath = (task: ScheduledTask) =>
    path.join(config.stateDir, "fork-upstream", encodeURIComponent(task.id));

  const git = (cwd: string, operation: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
    vcs.run({
      operation: `fork.upstream.${operation}`,
      command: "git",
      args,
      cwd,
      allowNonZeroExit: true,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });

  const decide = Effect.fn("UpstreamGate.decide")(function* (task: ScheduledTask) {
    const schedule = task.schedule;
    if (schedule.type !== "upstream") return { go: true, reason: "not upstream-triggered" };
    const upstream = parseRemoteRef(schedule.upstream);
    const base = parseRemoteRef(schedule.base);
    if (upstream === null || base === null) {
      return { go: false, reason: "upstream and base must be <remote>/<branch>" };
    }
    // Before the fetch: upstream lands commits all day, and a cooling task needn't look. The head
    // isn't marked fired while it cools, so the first check after it runs for whatever is newest.
    const cooldown = cooldownReason(
      task.lastRunAt === null ? null : Date.parse(task.lastRunAt),
      schedule.cooldownMs,
      yield* Clock.currentTimeMillis,
    );
    if (cooldown !== null) return { go: false, reason: cooldown };
    const hold = yield* projectHold(task).pipe(
      Effect.catch((cause) =>
        Effect.succeed(`could not list the project's threads (${String(cause)})`),
      ),
    );
    if (hold !== null) return { go: false, reason: hold };
    const project = yield* projects.getById(task.projectId);
    if (Option.isNone(project)) return { go: false, reason: "the project is gone" };
    const cwd = project.value.workspaceRoot;

    const refspecs = new Map<string, Array<string>>();
    for (const { remote, refspec } of [upstream, base]) {
      refspecs.set(remote, [...(refspecs.get(remote) ?? []), refspec]);
    }
    for (const [remote, specs] of refspecs) {
      const fetched = yield* git(
        cwd,
        "fetch",
        ["fetch", "--quiet", "--no-tags", remote, ...specs],
        FETCH_TIMEOUT_MS,
      );
      if (fetched.exitCode !== 0) {
        return { go: false, reason: `git fetch ${remote} failed: ${fetched.stderr.trim()}` };
      }
    }
    const head = yield* git(cwd, "rev-parse", [
      "rev-parse",
      "--verify",
      `${upstream.ref}^{commit}`,
    ]);
    if (head.exitCode !== 0)
      return { go: false, reason: `no ${schedule.upstream} in the checkout` };
    const upstreamSha = head.stdout.trim();
    // Exit 0: base contains it; 1: it doesn't; anything else (a missing base ref) is an error.
    const ancestor = yield* git(cwd, "merge-base", [
      "merge-base",
      "--is-ancestor",
      upstreamSha,
      base.ref,
    ]);
    if (ancestor.exitCode !== 0 && ancestor.exitCode !== 1) {
      return {
        go: false,
        reason: `could not compare with ${schedule.base}: ${ancestor.stderr.trim()}`,
      };
    }
    const lastFiredSha = yield* fs.readFileString(firedPath(task)).pipe(
      Effect.map((text) => text.trim() || null),
      Effect.orElseSucceed(() => null),
    );
    const verdict = upstreamVerdict({ upstreamSha, inBase: ancestor.exitCode === 0, lastFiredSha });
    if (verdict.go) {
      yield* fs.makeDirectory(path.dirname(firedPath(task)), { recursive: true });
      yield* fs.writeFileString(firedPath(task), `${upstreamSha}\n`);
    }
    return verdict;
  });

  return UpstreamGate.of({
    decide: Effect.fn("UpstreamGate.decideLogged")(function* (task: ScheduledTask) {
      const decision = yield* decide(task).pipe(
        Effect.catch((cause) =>
          Effect.succeed({ go: false, reason: `upstream check failed (${String(cause)})` }),
        ),
      );
      yield* Effect.logInfo("Upstream gate", {
        taskId: task.id,
        go: decision.go,
        reason: decision.reason,
      });
      return decision;
    }),
  });
});

export const layer = Layer.effect(UpstreamGate, make);
