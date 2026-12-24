import { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { isLocalLoopbackHost, isTailnetHost } from "@t3tools/shared/hostClassification";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import { TailnetConfig, type TailnetLink } from "./TailnetConfig.ts";
import { TailnetTrust } from "./TailnetTrust.ts";

// Pushed, not pulled: the linked-to side hands the other a code. Pulling would trust whoever a
// tailnet name stands for, and a hub relaying the internet stands for everyone. A forged offer
// only hands over a code that the receiver's own declared address then refuses.
const LINK_OFFER_ROUTE = "/api/fork/tailnet/link-offer";

/** A link this close to expiring is renewed with a fresh code. Peer links last 30 days. */
const RENEW_WITHIN = Duration.days(7);
const RECONCILE_EVERY = Duration.hours(1);
/** Peers restarting with this one get a moment to come up before the first round. */
const FIRST_ROUND_AFTER = Duration.seconds(20);
const OFFER_TIMEOUT = Duration.seconds(30);

export const LinkOfferWant = Schema.Struct({ want: Schema.NullOr(AuthMcpClientAccess) });
export const LinkOfferBody = Schema.Struct({ code: TrimmedNonEmptyString });
const LinkOfferOutcome = Schema.Struct({ linked: Schema.String });

const NO_STORE = { "cache-control": "no-store" };
const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: NO_STORE });

const originOf = (url: string) => URL.parse(url)?.origin;

/** Where a pairing code may go: what upstream's peer links send credentials to. */
const mayCarryCode = (url: string) => {
  const parsed = URL.parse(url);
  if (parsed === null) return false;
  if (parsed.protocol === "https:") return true;
  return (
    parsed.protocol === "http:" &&
    (isLocalLoopbackHost(parsed.hostname) || isTailnetHost(parsed.hostname))
  );
};

/** The access this server still wants from `declared`, or null while its link is current. */
const wantedAccess = Effect.fn("TailnetLinks.wantedAccess")(function* (
  links: PeerLinks.PeerLinks["Service"],
  declared: TailnetLink,
) {
  const declaredOrigins = new Set(declared.urls.map(originOf));
  const renewAfter = DateTime.add(yield* DateTime.now, {
    milliseconds: Duration.toMillis(RENEW_WITHIN),
  });
  for (const name of yield* links.names) {
    const link = yield* links.get(name.environmentId);
    if (Option.isNone(link)) continue;
    if (!link.value.urls.some((url) => declaredOrigins.has(originOf(url)))) continue;
    if (
      link.value.access === declared.access &&
      DateTime.isGreaterThan(link.value.expiresAt, renewAfter)
    ) {
      return null;
    }
  }
  return declared.access;
});

const routes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const config = yield* TailnetConfig;
    if (config === undefined) return;
    const trust = yield* TailnetTrust;
    const links = yield* PeerLinks.PeerLinks;
    // One link attempt at a time: two offers racing would register two clients at the peer.
    const linking = yield* Semaphore.make(1);

    /** The declared link for the tailnet node a request came from, or the response refusing it. */
    const offeringPeer = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      // Server to server only: a browser page must not be able to make this server link anywhere.
      if (request.headers.origin !== undefined) return refusal(403, "origin_not_allowed");
      const node = yield* trust.identify(request);
      if (Option.isNone(node)) return refusal(403, "not_a_tailnet_peer");
      const declared = config.links.find((link) => link.node === node.value.name);
      if (declared === undefined) return refusal(404, "not_a_declared_peer");
      if (links.disabled !== undefined) return refusal(409, "linked_environments_off");
      return declared;
    });

    yield* router.add(
      "GET",
      LINK_OFFER_ROUTE,
      Effect.gen(function* () {
        const declared = yield* offeringPeer;
        if (HttpServerResponse.isHttpServerResponse(declared)) return declared;
        const want = yield* wantedAccess(links, declared).pipe(Effect.option);
        if (Option.isNone(want)) return refusal(500, "link_state_unreadable");
        return HttpServerResponse.jsonUnsafe({ want: want.value }, { headers: NO_STORE });
      }),
    );

    yield* router.add(
      "POST",
      LINK_OFFER_ROUTE,
      Effect.gen(function* () {
        const declared = yield* offeringPeer;
        if (HttpServerResponse.isHttpServerResponse(declared)) return declared;
        const body = yield* HttpServerRequest.schemaBodyJson(LinkOfferBody).pipe(Effect.option);
        if (Option.isNone(body)) return refusal(400, "invalid_request");
        const [primary, ...alternates] = declared.urls;
        const linked = yield* links
          .link({
            url: primary,
            ...(alternates.length > 0 ? { alternateUrls: alternates } : {}),
            pairingCode: body.value.code,
            access: declared.access,
          })
          .pipe(linking.withPermits(1), Effect.result);
        if (linked._tag === "Failure") {
          yield* Effect.logWarning("A declared tailnet peer offered a link that did not work.", {
            node: declared.node,
            reason: linked.failure.message,
          });
          return HttpServerResponse.jsonUnsafe(
            { error: "link_failed", message: linked.failure.message },
            { status: 502, headers: NO_STORE },
          );
        }
        yield* Effect.logInfo("Linked a declared tailnet peer.", {
          node: declared.node,
          label: linked.success.label,
          access: declared.access,
        });
        return HttpServerResponse.jsonUnsafe(
          { linked: linked.success.label },
          { headers: NO_STORE },
        );
      }),
    );
  }),
);

/** Offers each declared peer a code to link here with, when it says it wants one. */
const offerTo = Effect.fn("TailnetLinks.offerTo")(function* (declared: TailnetLink) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  // A redirect could carry the code anywhere.
  const http = HttpClient.transform(yield* HttpClient.HttpClient, (response) =>
    Effect.provideService(response, FetchHttpClient.RequestInit, { redirect: "manual" }),
  );
  const failures: Array<string> = [];
  for (const url of declared.urls) {
    const origin = originOf(url);
    if (origin === undefined || !mayCarryCode(url)) {
      failures.push(`${url} is not https, loopback or a tailnet name`);
      continue;
    }
    const endpoint = `${origin}${LINK_OFFER_ROUTE}`;
    const asked = yield* http
      .get(endpoint)
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(LinkOfferWant)),
        Effect.timeout(OFFER_TIMEOUT),
        Effect.result,
      );
    if (asked._tag === "Failure") {
      failures.push(`${origin}: ${asked.failure.message}`);
      continue;
    }
    const want = asked.success.want;
    if (want === null) return "current" as const;
    const issued = yield* auth.issuePairingCredential({
      purpose: "peer-link",
      access: want,
      label: `Tailnet link · ${declared.node}`,
    });
    const offered = yield* HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.bodyJson({ code: issued.credential }),
      Effect.flatMap(http.execute),
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(LinkOfferOutcome)),
      Effect.timeout(OFFER_TIMEOUT),
      Effect.result,
    );
    if (offered._tag === "Success") return "linked" as const;
    // Unspent, it would sit in Sharing & access until it expired.
    yield* auth.revokePairingLink(issued.id).pipe(Effect.ignore);
    failures.push(`${origin}: ${offered.failure.message}`);
  }
  return yield* Effect.fail(failures.join("; "));
});

const reconcile = Effect.gen(function* () {
  const config = yield* TailnetConfig;
  if (config === undefined) return;
  yield* Effect.forEach(
    config.links,
    (declared) =>
      offerTo(declared).pipe(
        Effect.tap((outcome) =>
          outcome === "linked"
            ? Effect.logInfo("A declared tailnet peer linked to this environment.", {
                node: declared.node,
              })
            : Effect.void,
        ),
        Effect.catchCause((cause) =>
          Effect.logInfo("Could not offer a declared tailnet peer a link; retrying later.", {
            node: declared.node,
            cause,
          }),
        ),
      ),
    { concurrency: "unbounded", discard: true },
  );
});

const reconciler = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* TailnetConfig;
    if (config === undefined || config.links.length === 0) return;
    yield* Effect.sleep(FIRST_ROUND_AFTER).pipe(
      Effect.andThen(reconcile.pipe(Effect.repeat(Schedule.spaced(RECONCILE_EVERY)))),
      Effect.forkScoped,
    );
  }),
);

export const layer = Layer.mergeAll(routes, reconciler);
