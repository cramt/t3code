import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

/** One server the device's managed configuration says this app should be signed in to. */
export const DeclaredServer = Schema.Struct({
  url: Schema.String,
  /** Overrides the server's own name. */
  label: Schema.optionalKey(Schema.String),
});
export type DeclaredServer = typeof DeclaredServer.Type;

const decodeDeclaredServers = Schema.decodeSync(
  Schema.fromJsonString(Schema.Array(DeclaredServer)),
);

/** What a server was last seen as, and the session minted there. Kept so an offline server stays listed. */
export const CachedServer = Schema.Struct({
  origin: Schema.String,
  environmentId: Schema.String,
  label: Schema.String,
  token: Schema.String,
  expiresAtEpochMs: Schema.Number,
});
export type CachedServer = typeof CachedServer.Type;

const CachedServersJson = Schema.fromJsonString(Schema.Array(CachedServer));
const decodeCachedServers = Schema.decodeSync(CachedServersJson);
export const encodeCachedServers = Schema.encodeSync(CachedServersJson);

/** Sessions last 30 days; a new one is minted inside the last week, while the old one still works. */
export const RENEW_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

/** Null for a URL that isn't one; it's dropped rather than failing the rest. */
export function serverOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** Unset, empty or malformed all mean no declared servers: the app behaves as upstream's. */
export function parseDeclaredServers(raw: string | null): ReadonlyArray<DeclaredServer> {
  if (raw === null || raw.trim() === "") return [];
  try {
    return decodeDeclaredServers(raw).filter((server) => serverOrigin(server.url) !== null);
  } catch (error) {
    console.warn("[managed-servers] ignoring a managed configuration that doesn't decode", error);
    return [];
  }
}

export function parseCachedServers(raw: string | null): ReadonlyArray<CachedServer> {
  if (raw === null || raw.trim() === "") return [];
  try {
    return decodeCachedServers(raw);
  } catch {
    return [];
  }
}

export function needsNewSession(cached: CachedServer, nowEpochMs: number): boolean {
  return cached.expiresAtEpochMs - nowEpochMs < RENEW_WITHIN_MS;
}

/** In declaration order; a declared server never reached yet has nothing to register. */
export function managedRegistrations(
  declared: ReadonlyArray<DeclaredServer>,
  cache: ReadonlyArray<CachedServer>,
): ReadonlyArray<BearerConnectionRegistration> {
  const byOrigin = new Map(cache.map((server) => [server.origin, server]));
  const seen = new Set<string>();
  return declared.flatMap((server) => {
    const origin = serverOrigin(server.url);
    const cached = origin === null ? undefined : byOrigin.get(origin);
    // Two URLs reaching one machine would fight over the same environment.
    if (cached === undefined || seen.has(cached.environmentId)) return [];
    seen.add(cached.environmentId);
    const environmentId = EnvironmentId.make(cached.environmentId);
    const label = server.label ?? cached.label;
    const connectionId = `bearer:${environmentId}:${cached.origin}`;
    return [
      new BearerConnectionRegistration({
        target: new BearerConnectionTarget({ environmentId, label, connectionId }),
        profile: new BearerConnectionProfile({
          connectionId,
          environmentId,
          label,
          httpBaseUrl: `${cached.origin}/`,
          wsBaseUrl: `${cached.origin.replace(/^http/, "ws")}/`,
        }),
        credential: new BearerConnectionCredential({ token: cached.token }),
      }),
    ];
  });
}
