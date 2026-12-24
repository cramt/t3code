import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import {
  cooldownReason,
  type QuotaAccount,
  quotaVerdict,
  restartReason,
  stallReason,
} from "./quotaVerdict.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-01T12:00:00Z");
const thresholds = { minWeeklySurplus: 0.1, minSessionLeft: 0.5 };

function window(
  kind: "session" | "weekly",
  usedPercent: number,
  resetsInMs: number | null,
  extra: Partial<ServerProviderUsageWindow> = {},
): ServerProviderUsageWindow {
  return {
    id: kind === "weekly" ? "seven_day" : "five_hour",
    kind,
    label: kind,
    usedPercent,
    ...(resetsInMs === null
      ? {}
      : { resetsAt: DateTime.formatIso(DateTime.makeUnsafe(NOW + resetsInMs)) }),
    ...extra,
  };
}

function account(
  label: string,
  ...windows: ReadonlyArray<ServerProviderUsageWindow>
): QuotaAccount {
  return { label, windows };
}

describe("quotaVerdict", () => {
  it("goes when the week is ahead of pace and the session has room", () => {
    // Half the week left to run, 30% used: 0.7 left - 0.5 to run = 0.2 ahead.
    const verdict = quotaVerdict(
      [account("a", window("weekly", 30, 3.5 * DAY), window("session", 20, 2 * HOUR))],
      thresholds,
      NOW,
    );
    expect(verdict.go).toBe(true);
    expect(verdict.weeklySurplus).toBeCloseTo(0.2);
    expect(verdict.sessionLeft).toBeCloseTo(0.8);
  });

  it("holds when the week is behind pace", () => {
    const verdict = quotaVerdict([account("a", window("weekly", 60, 3.5 * DAY))], thresholds, NOW);
    expect(verdict.go).toBe(false);
    expect(verdict.weeklySurplus).toBeCloseTo(-0.1);
  });

  it("holds when the session is nearly spent, however far ahead the week is", () => {
    const verdict = quotaVerdict(
      [account("a", window("weekly", 0, 1 * DAY), window("session", 70, 2 * HOUR))],
      thresholds,
      NOW,
    );
    expect(verdict.go).toBe(false);
    expect(verdict.sessionLeft).toBeCloseTo(0.3);
  });

  it("sums the pool's surplus, so a later account covers one behind pace", () => {
    // Shaped like 2026-12-09: the fill-first account is behind, the other barely touched.
    const verdict = quotaVerdict(
      [
        account("later", window("weekly", 2, 5 * DAY), window("session", 90, 2 * HOUR)),
        account("sooner", window("weekly", 75, 2.5 * DAY), window("session", 8, 2 * HOUR)),
      ],
      thresholds,
      NOW,
    );
    expect(verdict.go).toBe(true);
    expect(verdict.weeklySurplus).toBeCloseTo(0.25 - 2.5 / 7 + (0.98 - 5 / 7));
    // The session judged is the one the hub spends next.
    expect(verdict.account).toBe("sooner");
    expect(verdict.sessionLeft).toBeCloseTo(0.92);
  });

  it("holds when the whole pool is behind pace", () => {
    const verdict = quotaVerdict(
      [
        account("later", window("weekly", 40, 5 * DAY)),
        account("sooner", window("weekly", 75, 2.5 * DAY)),
      ],
      thresholds,
      NOW,
    );
    expect(verdict.go).toBe(false);
  });

  it("skips an account with 5% or less of its week left", () => {
    const verdict = quotaVerdict(
      [
        account("spent", window("weekly", 96, 1 * HOUR)),
        account("fresh", window("weekly", 10, 5 * DAY)),
      ],
      thresholds,
      NOW,
    );
    expect(verdict.account).toBe("fresh");
  });

  it("reads windows that haven't started as wholly left", () => {
    // A fresh week has all of itself still to run, so it's exactly on pace.
    const fresh = quotaVerdict([account("a", window("weekly", 0, null))], thresholds, NOW);
    expect(fresh.weeklySurplus).toBeCloseTo(0);
    const freshSession = quotaVerdict(
      [account("a", window("weekly", 0, 1 * DAY), window("session", 0, null))],
      thresholds,
      NOW,
    );
    expect(freshSession.sessionLeft).toBe(1);
  });

  it("ignores model-scoped weekly windows", () => {
    const verdict = quotaVerdict(
      [
        account(
          "a",
          window("weekly", 99, 1 * DAY, { id: "seven_day_opus", modelIds: ["claude-opus"] }),
          window("weekly", 10, 1 * DAY),
        ),
      ],
      thresholds,
      NOW,
    );
    expect(verdict.go).toBe(true);
  });

  it("says why when there is nothing to judge", () => {
    expect(quotaVerdict([], thresholds, NOW)).toMatchObject({
      go: false,
      reason: "no quota readings for this task's provider",
    });
    expect(
      quotaVerdict([account("a", window("weekly", 99, 1 * DAY))], thresholds, NOW).reason,
    ).toMatch(/more than 5%/);
  });
});

describe("stallReason", () => {
  it("holds after three starts within 30 minutes, for 3 hours from the last", () => {
    const starts = [NOW - 10 * 60_000, NOW - 20 * 60_000, NOW - 35 * 60_000];
    expect(stallReason(starts, NOW)).toMatch(/3 runs started within 25 min/);
    expect(stallReason(starts, NOW + 3 * HOUR)).toBeNull();
  });

  it("doesn't hold for runs that took their time, or fewer than three", () => {
    expect(stallReason([NOW - HOUR, NOW - 2 * HOUR, NOW - 3 * HOUR], NOW)).toBeNull();
    expect(stallReason([NOW - 60_000, NOW - 120_000], NOW)).toBeNull();
  });
});

describe("cooldownReason", () => {
  it("holds until the cooldown has passed since the last start", () => {
    expect(cooldownReason(NOW - HOUR, 6 * HOUR, NOW)).toMatch(
      /started 60 min ago, 300 min of the 360 min cooldown left/,
    );
    expect(cooldownReason(NOW - 6 * HOUR, 6 * HOUR, NOW)).toBeNull();
  });

  it("doesn't hold a task that never ran or has no cooldown", () => {
    expect(cooldownReason(null, 6 * HOUR, NOW)).toBeNull();
    expect(cooldownReason(NOW - 60_000, undefined, NOW)).toBeNull();
  });
});

describe("restartReason", () => {
  it("holds for 10 minutes after the server starts, so interrupted runs can resume", () => {
    expect(restartReason(NOW - 2 * 60_000, NOW)).toMatch(/started 2 min ago/);
    expect(restartReason(NOW - 10 * 60_000, NOW)).toBeNull();
  });
});
