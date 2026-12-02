import { describe, expect, it } from "@effect/vitest";

import { parseRemoteRef, upstreamVerdict } from "./upstreamVerdict.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("upstreamVerdict", () => {
  it("runs for a head the base lacks", () => {
    expect(upstreamVerdict({ upstreamSha: SHA, inBase: false, lastFiredSha: null }).go).toBe(true);
  });

  it("runs again once upstream moves past the head it last ran for", () => {
    expect(
      upstreamVerdict({ upstreamSha: SHA, inBase: false, lastFiredSha: "f".repeat(40) }).go,
    ).toBe(true);
  });

  it("holds once the base contains upstream", () => {
    const verdict = upstreamVerdict({ upstreamSha: SHA, inBase: true, lastFiredSha: null });
    expect(verdict).toEqual({ go: false, reason: "base already contains upstream 0123456789ab" });
  });

  it("holds on a head it already ran for, so a failed sync doesn't repeat", () => {
    expect(upstreamVerdict({ upstreamSha: SHA, inBase: false, lastFiredSha: SHA }).go).toBe(false);
  });
});

describe("parseRemoteRef", () => {
  it("splits the remote off at the first slash", () => {
    expect(parseRemoteRef("upstream/release/1.x")).toEqual({
      remote: "upstream",
      refspec: "+refs/heads/release/1.x:refs/remotes/upstream/release/1.x",
      ref: "refs/remotes/upstream/release/1.x",
    });
  });

  it("rejects a ref with no remote or no branch", () => {
    expect(parseRemoteRef("main")).toBeNull();
    expect(parseRemoteRef("/main")).toBeNull();
    expect(parseRemoteRef("upstream/")).toBeNull();
  });
});
