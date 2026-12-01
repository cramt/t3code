import { describe, expect, it } from "vite-plus/test";

import {
  type CachedServer,
  managedRegistrations,
  needsNewSession,
  parseDeclaredServers,
  RENEW_WITHIN_MS,
} from "./managedServersLogic";

const luna: CachedServer = {
  origin: "https://luna.example.ts.net",
  environmentId: "env-luna",
  label: "luna",
  token: "token-luna",
  expiresAtEpochMs: 1_000_000_000,
};

describe("parseDeclaredServers", () => {
  it("is empty when nothing is configured", () => {
    expect(parseDeclaredServers(null)).toEqual([]);
    expect(parseDeclaredServers("  ")).toEqual([]);
  });

  it("ignores a configuration that doesn't decode, rather than half of it", () => {
    expect(parseDeclaredServers("{not json")).toEqual([]);
    expect(parseDeclaredServers('[{"label":"no url"}]')).toEqual([]);
  });

  it("drops entries that aren't http(s) URLs and keeps the rest", () => {
    expect(
      parseDeclaredServers(
        JSON.stringify([
          { url: "ftp://x" },
          { url: "nope" },
          { url: "https://luna.example.ts.net" },
        ]),
      ),
    ).toEqual([{ url: "https://luna.example.ts.net" }]);
  });
});

describe("managedRegistrations", () => {
  it("registers a reached server as a bearer connection at its origin", () => {
    const [registration] = managedRegistrations(
      [{ url: "https://luna.example.ts.net/some/path" }],
      [luna],
    );
    expect(registration?.target.environmentId).toBe("env-luna");
    expect(registration?.target.label).toBe("luna");
    expect(registration?.profile.httpBaseUrl).toBe("https://luna.example.ts.net/");
    expect(registration?.profile.wsBaseUrl).toBe("wss://luna.example.ts.net/");
    expect(registration?.profile.connectionId).toBe("bearer:env-luna:https://luna.example.ts.net");
    expect(registration?.credential).toMatchObject({ token: "token-luna" });
  });

  it("leaves out a declared server it has never reached", () => {
    expect(managedRegistrations([{ url: "https://saturn.example.ts.net" }], [luna])).toEqual([]);
  });

  it("uses a declared label over the server's own", () => {
    const [registration] = managedRegistrations(
      [{ url: "https://luna.example.ts.net", label: "Home" }],
      [luna],
    );
    expect(registration?.target.label).toBe("Home");
  });

  it("registers one machine once when two URLs reach it", () => {
    const viaLan = { ...luna, origin: "http://192.168.1.2:3773" };
    expect(
      managedRegistrations(
        [{ url: "https://luna.example.ts.net" }, { url: "http://192.168.1.2:3773" }],
        [luna, viaLan],
      ),
    ).toHaveLength(1);
  });
});

describe("needsNewSession", () => {
  it("renews inside the last week, not before", () => {
    expect(needsNewSession(luna, luna.expiresAtEpochMs - RENEW_WITHIN_MS - 1)).toBe(false);
    expect(needsNewSession(luna, luna.expiresAtEpochMs - RENEW_WITHIN_MS + 1)).toBe(true);
  });
});
