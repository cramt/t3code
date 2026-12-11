// oxlint-disable effecttsgo/node-builtin-import -- tailscaled's LocalAPI is HTTP over a Unix socket, which fetch cannot reach.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import {
  isLocalLoopbackHost,
  isSharedAddressSpaceHost,
  isTailnetHost,
  normalizeHostname,
} from "@t3tools/shared/hostClassification";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { TailnetClient } from "./TailnetConfig.ts";

/** The header a proxy on the declared socket names the tailnet client in. */
export const PROXY_CLIENT_HEADER = "t3-tailnet-client";

export interface TailnetNode {
  /** The MagicDNS host label, `saturn` for `saturn.example.ts.net`. */
  readonly name: string;
  readonly tags: ReadonlyArray<string>;
  /** Tailscale's id for the node, which survives renames. */
  readonly stableId: string;
}

/** How a request reached this server, which decides whose address it carries. */
export type RequestTransport =
  | {
      /** Over the declared proxy socket: the proxy names the client it accepted. */
      readonly _tag: "Proxied";
      readonly clientHeader: string | undefined;
    }
  | {
      /** Over TCP: the peer of the connection is the client. Headers name nobody. */
      readonly _tag: "Direct";
      readonly remoteAddress: string | undefined;
    };

const isTailnetAddress = (address: string) =>
  isSharedAddressSpaceHost(address) || isTailnetHost(address);

/**
 * The tailnet address to ask tailscaled about, or none. Only a proxied request's header counts,
 * so a client that sends the header itself over TCP is judged by its own address. Loopback and
 * LAN addresses are never asked about: tailscaled only knows tailnet ones.
 */
export const tailnetAddressOf = (transport: RequestTransport): Option.Option<string> => {
  const raw =
    transport._tag === "Proxied"
      ? transport.clientHeader?.trim()
      : transport.remoteAddress?.replace(/^::ffff:/i, "");
  if (raw === undefined || raw.includes(",") || NodeNet.isIP(raw) === 0) return Option.none();
  if (isLocalLoopbackHost(raw) || !isTailnetAddress(raw)) return Option.none();
  return Option.some(raw);
};

const isTrustedClient = (clients: ReadonlyArray<TailnetClient>, node: TailnetNode) =>
  clients.some((client) =>
    client.startsWith("tag:") ? node.tags.includes(client) : client === node.name,
  );

const firstHeaderValue = (value: string | undefined) => value?.split(",")[0]?.trim();

const hostnameOf = (host: string | undefined) => {
  if (host === undefined || host.length === 0) return undefined;
  const parsed = URL.parse(`http://${host}`);
  return parsed === null ? undefined : normalizeHostname(parsed.hostname);
};

/**
 * Tailnet trust is ambient, like a cookie, so a page on another site must not ride on it. The
 * request has to name this server by a tailnet name or address (so a rebound DNS name cannot
 * reach it) and come from no browser origin, or this server's own.
 */
export const mayRideTailnetTrust = (headers: Readonly<Record<string, string | undefined>>) => {
  const host = firstHeaderValue(headers.host);
  const hostname = hostnameOf(host);
  if (hostname === undefined || !isTailnetAddress(hostname)) return false;
  const fetchSite = headers["sec-fetch-site"];
  if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = headers.origin;
  if (origin === undefined) return true;
  const originUrl = URL.parse(origin);
  return originUrl !== null && originUrl.host.toLowerCase() === host?.toLowerCase();
};

export class TailnetWhoisUnavailable extends Schema.TaggedError<TailnetWhoisUnavailable>()(
  "TailnetWhoisUnavailable",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}

export type Whois = (
  address: string,
) => Effect.Effect<Option.Option<TailnetNode>, TailnetWhoisUnavailable>;

/**
 * The node behind a request, if it reached this server from the tailnet. Fails closed: when
 * tailscaled cannot be asked, nobody is identified.
 */
export const identify = (transport: RequestTransport, whois: Whois) =>
  Option.match(tailnetAddressOf(transport), {
    onNone: () => Effect.succeedNone,
    onSome: (address) =>
      whois(address).pipe(
        Effect.catchTags({
          TailnetWhoisUnavailable: (error) =>
            Effect.logWarning(
              "Could not ask tailscaled who a tailnet client is; not trusting it.",
              {
                reason: error.message,
              },
            ).pipe(Effect.as(Option.none<TailnetNode>())),
        }),
      ),
  });

/**
 * The trust decision: the node behind a request when it is one the declaration trusts as the
 * owner, and the request may ride on that (see `mayRideTailnetTrust`).
 */
export const trustedClientNode = Effect.fn("TailnetIdentity.trustedClientNode")(function* (input: {
  readonly transport: RequestTransport;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly clients: ReadonlyArray<TailnetClient>;
  readonly whois: Whois;
}) {
  if (input.clients.length === 0 || !mayRideTailnetTrust(input.headers)) return Option.none();
  const node = yield* identify(input.transport, input.whois);
  if (Option.isSome(node) && !isTrustedClient(input.clients, node.value)) {
    yield* Effect.logDebug("A tailnet node that is not declared trusted asked in.", {
      node: node.value.name,
    });
    return Option.none();
  }
  return node;
});

const WhoisResponse = Schema.Struct({
  Node: Schema.Struct({
    Name: Schema.String,
    StableID: Schema.String,
    Tags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  }),
});
const decodeWhoisResponse = Schema.decodeUnknownEffect(Schema.fromJsonString(WhoisResponse));

const WHOIS_TIMEOUT_MS = 2_000;

/** Asks the local tailscaled, which knows every peer by the WireGuard key it authenticated. */
export const localApiWhois =
  (socketPath: string): Whois =>
  (address) =>
    Effect.callback<{ readonly status: number; readonly body: string }, TailnetWhoisUnavailable>(
      (resume) => {
        const request = NodeHttp.request(
          {
            socketPath,
            // tailscaled routes LocalAPI requests by this host name.
            host: "local-tailscaled.sock",
            path: `/localapi/v0/whois?addr=${encodeURIComponent(address)}`,
            timeout: WHOIS_TIMEOUT_MS,
          },
          (response) => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => (body += chunk));
            response.on("end", () =>
              resume(Effect.succeed({ status: response.statusCode ?? 0, body })),
            );
            response.on("error", (cause) =>
              resume(Effect.fail(new TailnetWhoisUnavailable({ message: cause.message, cause }))),
            );
          },
        );
        request.on("timeout", () => request.destroy(new Error("tailscaled did not answer")));
        request.on("error", (cause) =>
          resume(Effect.fail(new TailnetWhoisUnavailable({ message: cause.message, cause }))),
        );
        request.end();
        return Effect.sync(() => request.destroy());
      },
    ).pipe(
      Effect.flatMap(({ status, body }) => {
        // tailscaled answers 404 for an address no peer holds.
        if (status === 404) return Effect.succeedNone;
        if (status !== 200) {
          return Effect.fail(
            new TailnetWhoisUnavailable({ message: `tailscaled answered ${status}` }),
          );
        }
        return decodeWhoisResponse(body).pipe(
          Effect.mapError(
            (cause) =>
              new TailnetWhoisUnavailable({ message: "tailscaled answered unreadably", cause }),
          ),
          Effect.map((found) =>
            Option.some({
              name: found.Node.Name.split(".")[0]!.toLowerCase(),
              tags: found.Node.Tags ?? [],
              stableId: found.Node.StableID,
            }),
          ),
        );
      }),
    );
