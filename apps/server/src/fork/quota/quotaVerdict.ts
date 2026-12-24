import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** An account at or under this share of its week counts as spent: it isn't used next, and its overspend is sunk. */
const SPENT_WEEKLY_LEFT = 0.05;

export interface QuotaAccount {
  readonly label: string;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
}

export interface QuotaThresholds {
  readonly minWeeklySurplus: number;
  readonly minSessionLeft: number;
}

export type QuotaVerdict =
  | {
      readonly go: true;
      readonly account: string;
      readonly weeklySurplus: number;
      readonly sessionLeft: number;
      readonly reason: string;
    }
  | {
      readonly go: false;
      readonly account: string | null;
      readonly weeklySurplus: number | null;
      readonly sessionLeft: number | null;
      readonly reason: string;
    };

/** The account-wide window of a kind: model-scoped weekly windows (per-model caps) don't say how much is left overall. */
function windowOf(account: QuotaAccount, kind: "session" | "weekly") {
  return account.windows.find(
    (window) =>
      window.kind === kind && (window.modelIds === undefined || window.modelIds.length === 0),
  );
}

function leftOf(window: ServerProviderUsageWindow): number {
  return Math.min(1, Math.max(0, 1 - window.usedPercent / 100));
}

function resetMs(window: ServerProviderUsageWindow): number | null {
  if (window.resetsAt === undefined) return null;
  const ms = Date.parse(window.resetsAt);
  return Number.isNaN(ms) ? null : ms;
}

function format(value: number): string {
  return value.toFixed(2);
}

function weeklySurplusOf(weekly: ServerProviderUsageWindow, nowMs: number): number {
  const reset = resetMs(weekly);
  const durationMs =
    weekly.windowDurationMins === undefined ? WEEK_MS : weekly.windowDurationMins * 60_000;
  // A window with no reset time hasn't started: all of it is still to run.
  const stillToRun = reset === null ? 1 : Math.min(1, Math.max(0, (reset - nowMs) / durationMs));
  return leftOf(weekly) - stillToRun;
}

/**
 * Whether a run fits in quota that would otherwise go unused: the pool's weekly surplus, summed
 * over its accounts, must clear the threshold, and the account spent next (soonest weekly reset
 * with any left) must have room in its session. FORK.md, "Quota-gated tasks", has the why.
 */
export function quotaVerdict(
  accounts: ReadonlyArray<QuotaAccount>,
  thresholds: QuotaThresholds,
  nowMs: number,
): QuotaVerdict {
  const usable = accounts.flatMap((account) => {
    const weekly = windowOf(account, "weekly");
    if (weekly === undefined || leftOf(weekly) <= SPENT_WEEKLY_LEFT) return [];
    return [{ account, weekly, surplus: weeklySurplusOf(weekly, nowMs) }];
  });
  if (usable.length === 0) {
    return {
      go: false,
      account: null,
      weeklySurplus: null,
      sessionLeft: null,
      reason:
        accounts.length === 0
          ? "no quota readings for this task's provider"
          : `no account has more than ${SPENT_WEEKLY_LEFT * 100}% of its weekly quota left`,
    };
  }
  const next = usable.reduce((soonest, candidate) =>
    (resetMs(candidate.weekly) ?? Infinity) < (resetMs(soonest.weekly) ?? Infinity)
      ? candidate
      : soonest,
  );
  const weeklySurplus = usable.reduce((sum, entry) => sum + entry.surplus, 0);
  const session = windowOf(next.account, "session");
  // Likewise a fresh session window reads as wholly left.
  const sessionLeft = session === undefined || resetMs(session) === null ? 1 : leftOf(session);
  const go =
    weeklySurplus >= thresholds.minWeeklySurplus && sessionLeft >= thresholds.minSessionLeft;
  const perAccount =
    usable.length === 1
      ? ""
      : ` (${usable.map((entry) => `${entry.account.label} ${format(entry.surplus)}`).join(", ")})`;
  const reason = `weekly surplus ${format(weeklySurplus)}${perAccount} (want ${format(
    thresholds.minWeeklySurplus,
  )}), ${next.account.label} session ${format(sessionLeft)} left (want ${format(
    thresholds.minSessionLeft,
  )})`;
  return go
    ? { go, account: next.account.label, weeklySurplus, sessionLeft, reason }
    : { go, account: next.account.label, weeklySurplus, sessionLeft, reason };
}

/** Top-level threads' creation times, newest first. */
export function stallReason(createdAtMs: ReadonlyArray<number>, nowMs: number): string | null {
  // Three starts within 30 minutes are three runs that ended at once: something makes every run
  // give up at the start (a dirty tree left by a dead run did it 45 times in six hours). Held 3h
  // from the last start; it clears by itself.
  const newest = createdAtMs.toSorted((a, b) => b - a);
  const [first, , third] = newest;
  if (first === undefined || third === undefined) return null;
  if (first - third >= 30 * 60_000 || nowMs - first >= 3 * 60 * 60_000) return null;
  return `3 runs started within ${Math.floor((first - third) / 60_000)} min, the last ${Math.floor(
    (nowMs - first) / 60_000,
  )} min ago; held 3h from the last start`;
}

const RESTART_GRACE_MS = 10 * 60_000;

/**
 * Why a gated task waits out a server restart, or null. A restart interrupts every turn and the
 * server resumes them a minute or two later; until then a run that is still going reads as an idle
 * thread, and the hold would start a second run into its checkout (chancellor batch 63, started
 * 2 minutes after a deploy while batch 61 waited to be resumed, 2026-12-05).
 */
export function restartReason(serverStartedAtMs: number, nowMs: number): string | null {
  const leftMs = serverStartedAtMs + RESTART_GRACE_MS - nowMs;
  if (leftMs <= 0) return null;
  return `the server started ${Math.floor((nowMs - serverStartedAtMs) / 60_000)} min ago; interrupted runs get ${RESTART_GRACE_MS / 60_000} min to resume`;
}

/**
 * Why a quota or upstream task is still cooling down, or null. Counted from the last run's start: the project
 * hold already covers the run itself, so a cooldown shorter than a run adds nothing.
 */
export function cooldownReason(
  lastRunAtMs: number | null,
  cooldownMs: number | undefined,
  nowMs: number,
): string | null {
  if (lastRunAtMs === null || cooldownMs === undefined) return null;
  const leftMs = lastRunAtMs + cooldownMs - nowMs;
  if (leftMs <= 0) return null;
  return `cooling down: last run started ${Math.floor((nowMs - lastRunAtMs) / 60_000)} min ago, ${Math.ceil(
    leftMs / 60_000,
  )} min of the ${Math.round(cooldownMs / 60_000)} min cooldown left`;
}
