import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { AuthAdministrativeClientScopes } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as AuthSessions from "../../persistence/AuthSessions.ts";
import { TailnetConfig } from "./TailnetConfig.ts";
import {
  identify,
  localApiWhois,
  PROXY_CLIENT_HEADER,
  type RequestTransport,
  type TailnetNode,
  trustedClientNode,
  type Whois,
} from "./TailnetIdentity.ts";
import { isProxiedConnection } from "./TailnetProxySocket.ts";

export interface TailnetTrustService {
  /** The tailnet node a request came from, whether or not it is trusted. */
  readonly identify: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<Option.Option<TailnetNode>>;
  /** The owner's session for a request from a trusted node that carries no credential. */
  readonly authenticate: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<Option.Option<AuthenticatedSession>>;
}

const disabled: TailnetTrustService = {
  identify: () => Effect.succeedNone,
  authenticate: () => Effect.succeedNone,
};

/** Off unless `T3CODE_TAILNET_CONFIG` declares a tailnet, so upstream's tests and paths are unchanged. */
export class TailnetTrust extends Context.Reference<TailnetTrustService>(
  "t3/fork/tailnet/TailnetTrust",
  { defaultValue: () => disabled },
) {}

const transportOf = (request: HttpServerRequest.HttpServerRequest): RequestTransport => {
  const socket = NodeHttpServerRequest.toIncomingMessage(request).socket;
  return isProxiedConnection(socket)
    ? { _tag: "Proxied", clientHeader: request.headers[PROXY_CLIENT_HEADER] }
    : { _tag: "Direct", remoteAddress: socket.remoteAddress };
};

// Nodes keep their addresses for as long as they exist, so a short memory only spares
// tailscaled a question per request; a node removed from the tailnet loses trust within it.
const WHOIS_MEMORY_MS = 10_000;

const cachedWhois = (whois: Whois): Whois => {
  const remembered = new Map<string, { at: number; node: Option.Option<TailnetNode> }>();
  return (address) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const hit = remembered.get(address);
      if (hit !== undefined && now - hit.at < WHOIS_MEMORY_MS) return hit.node;
      const node = yield* whois(address);
      remembered.set(address, { at: now, node });
      return node;
    });
};

/** Like the reusable dev session: the row exists so tickets, sockets and listings work. */
const NEVER_EXPIRES = DateTime.makeUnsafe("9999-12-31T23:59:59.999Z");

const make = Effect.fn("TailnetTrust.make")(function* (whois: Whois) {
  const config = yield* TailnetConfig;
  if (config === undefined) return disabled;
  const sessions = yield* AuthSessions.AuthSessionRepository;
  const random = yield* SecureRandom.SecureRandom;
  const lookup = cachedWhois(whois);
  const sessionLock = yield* Semaphore.make(1);
  const currentSession = new Map<string, AuthSessionId>();

  const identifyRequest: TailnetTrustService["identify"] = (request) =>
    identify(transportOf(request), lookup);

  /**
   * One session row per node, reused across requests and restarts. Revoking it in Sharing &
   * access ends its sockets, and the next request gets a fresh row: the declaration, not the
   * row, is what trusts the node.
   */
  const sessionFor = Effect.fn("TailnetTrust.sessionFor")(function* (
    node: TailnetNode,
    address: string | undefined,
  ) {
    const base = `tailnet-${node.stableId.replace(/[^A-Za-z0-9]/g, "")}`;
    let sessionId = currentSession.get(node.stableId) ?? AuthSessionId.make(base);
    for (;;) {
      const row = yield* sessions.getById({ sessionId });
      if (Option.isSome(row) && row.value.revokedAt === null) {
        currentSession.set(node.stableId, sessionId);
        return row.value;
      }
      if (Option.isNone(row)) {
        yield* sessions.createIfAbsent({
          sessionId,
          subject: `tailnet:${node.name}`,
          scopes: AuthAdministrativeClientScopes,
          method: "bearer-access-token",
          client: {
            label: `Tailnet · ${node.name}`,
            ipAddress: address ?? null,
            userAgent: null,
            deviceType: "unknown",
            os: null,
            browser: null,
          },
          issuedAt: yield* DateTime.now,
          expiresAt: NEVER_EXPIRES,
        });
        continue;
      }
      const suffix = Hex.encode(yield* random.randomBytes(4));
      sessionId = AuthSessionId.make(`${base}-${suffix}`);
    }
  }, sessionLock.withPermits(1));

  const authenticate: TailnetTrustService["authenticate"] = Effect.fn("TailnetTrust.authenticate")(
    function* (request) {
      const transport = transportOf(request);
      const node = yield* trustedClientNode({
        transport,
        headers: request.headers,
        clients: config.trustedClients,
        whois: lookup,
      });
      if (Option.isNone(node)) return Option.none();
      const row = yield* sessionFor(
        node.value,
        transport._tag === "Direct" ? transport.remoteAddress : transport.clientHeader,
      );
      return Option.some({
        sessionId: row.sessionId,
        subject: row.subject,
        method: row.method,
        scopes: row.scopes,
      } satisfies AuthenticatedSession);
    },
    // A storage failure must not sign anyone in, and must not turn into a 500 either.
    Effect.catchCause((cause) =>
      Effect.logError("Tailnet trust could not issue a session.", { cause }).pipe(
        Effect.as(Option.none<AuthenticatedSession>()),
      ),
    ),
  );

  return { identify: identifyRequest, authenticate } satisfies TailnetTrustService;
});

export const layer = Layer.effect(
  TailnetTrust,
  Effect.gen(function* () {
    const config = yield* TailnetConfig;
    return yield* make(
      localApiWhois(config?.tailscaledSocket ?? "/var/run/tailscale/tailscaled.sock"),
    );
  }),
).pipe(Layer.provide(AuthSessions.layer));
