import type { PlatformConnectionRegistration } from "@t3tools/client-runtime/connection";
import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Platform } from "react-native";

import {
  type CachedServer,
  type DeclaredServer,
  encodeCachedServers,
  managedRegistrations,
  needsNewSession,
  parseCachedServers,
  parseDeclaredServers,
  serverOrigin,
} from "./managedServersLogic";

/** The managed configuration key: a JSON array of `{ url, label? }`. */
const SERVERS_KEY = "servers";
const CACHE_KEY = "t3code.fork.managed-servers.v1";
const REQUEST_TIMEOUT_MS = 10_000;
const ROUND_INTERVAL = "5 minutes";

interface ManagedConfigNativeModule {
  getString(key: string): string | null;
}

const managedConfig: ManagedConfigNativeModule | null =
  Platform.OS === "android"
    ? requireOptionalNativeModule<ManagedConfigNativeModule>("T3ManagedConfig")
    : null;

async function request(url: string, init: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function field(body: unknown, key: string): unknown {
  return typeof body === "object" && body !== null
    ? (body as Record<string, unknown>)[key]
    : undefined;
}

async function sessionWorks(origin: string, token: string): Promise<boolean> {
  const body = await request(`${origin}/api/auth/session`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return field(body, "authenticated") === true;
}

/**
 * A pairing code with no credential is only handed to a node the server's
 * tailnet trust names (FORK.md, "Tailnet trust and declared links"); it's
 * redeemed for an ordinary bearer session at once.
 */
async function mintSession(
  origin: string,
  nowEpochMs: number,
): Promise<{ readonly token: string; readonly expiresAtEpochMs: number }> {
  const label = `${Platform.OS} app (managed)`;
  const code = field(
    await request(`${origin}/api/auth/pairing-token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    }),
    "credential",
  );
  if (typeof code !== "string") throw new Error(`${origin} handed out no pairing code`);
  const access = await request(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: code,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
      client_label: label,
      client_device_type: "mobile",
    }).toString(),
  });
  const token = field(access, "access_token");
  const expiresIn = field(access, "expires_in");
  if (typeof token !== "string" || typeof expiresIn !== "number") {
    throw new Error(`${origin} returned no access token`);
  }
  return { token, expiresAtEpochMs: nowEpochMs + expiresIn * 1000 };
}

/** Whatever fails keeps the last good entry, so a server that's down stays listed as it was. */
async function refreshServer(
  server: DeclaredServer,
  cached: CachedServer | undefined,
): Promise<CachedServer | undefined> {
  const origin = serverOrigin(server.url);
  if (origin === null) return undefined;
  try {
    const descriptor = await request(`${origin}/.well-known/t3/environment`);
    const environmentId = field(descriptor, "environmentId");
    const label = field(descriptor, "label");
    if (typeof environmentId !== "string" || typeof label !== "string") return cached;
    const now = Date.now();
    const reusable =
      cached !== undefined &&
      cached.environmentId === environmentId &&
      !needsNewSession(cached, now) &&
      (await sessionWorks(origin, cached.token));
    const session = reusable ? cached : await mintSession(origin, now);
    return {
      origin,
      environmentId,
      label,
      token: session.token,
      expiresAtEpochMs: session.expiresAtEpochMs,
    };
  } catch (error) {
    console.warn(`[managed-servers] couldn't refresh ${origin}`, error);
    return cached;
  }
}

async function loadCache(): Promise<ReadonlyArray<CachedServer>> {
  try {
    return parseCachedServers(await SecureStore.getItemAsync(CACHE_KEY));
  } catch {
    return [];
  }
}

async function refreshAll(
  declared: ReadonlyArray<DeclaredServer>,
): Promise<ReadonlyArray<CachedServer>> {
  const cache = await loadCache();
  const byOrigin = new Map(cache.map((server) => [server.origin, server]));
  const refreshed = await Promise.all(
    declared.map((server) => {
      const origin = serverOrigin(server.url);
      return refreshServer(server, origin === null ? undefined : byOrigin.get(origin));
    }),
  );
  // Only what's still declared is kept, so an undeclared server's session goes with it.
  const next = refreshed.filter((server): server is CachedServer => server !== undefined);
  try {
    await SecureStore.setItemAsync(CACHE_KEY, encodeCachedServers(next));
  } catch (error) {
    console.warn("[managed-servers] couldn't save sessions", error);
  }
  return next;
}

/**
 * The servers this device's managed configuration declares, as platform-managed
 * environments: listed without pairing, removed when undeclared, and not
 * removable by hand. The configuration is read once per app start; whoever
 * changes it restarts the app.
 */
export const managedServerRegistrations: Stream.Stream<
  ReadonlyArray<PlatformConnectionRegistration>
> = Stream.unwrap(
  Effect.sync(() => {
    const declared = parseDeclaredServers(managedConfig?.getString(SERVERS_KEY) ?? null);
    // Nothing declared: upstream's behavior, and nothing it once declared is touched.
    if (declared.length === 0) return Stream.empty;
    const cached = Stream.fromEffect(Effect.promise(loadCache));
    const rounds = Stream.fromEffect(Effect.promise(() => refreshAll(declared))).pipe(
      Stream.repeat(Schedule.spaced(ROUND_INTERVAL)),
    );
    return Stream.concat(cached, rounds).pipe(
      Stream.map((cache) => managedRegistrations(declared, cache)),
    );
  }),
);
