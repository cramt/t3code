// oxlint-disable effecttsgo/node-builtin-import -- A stand-in tailscaled on a real Unix socket.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  localApiWhois,
  mayRideTailnetTrust,
  type RequestTransport,
  type TailnetNode,
  TailnetWhoisUnavailable,
  tailnetAddressOf,
  trustedClientNode,
  type Whois,
} from "./TailnetIdentity.ts";

const SATURN_IP = "100.112.11.110";
const LUNA_IP = "100.102.220.40";
const saturn: TailnetNode = { name: "saturn", tags: ["tag:fleet"], stableId: "nSaturnCNTRL" };
const luna: TailnetNode = { name: "luna", tags: ["tag:fleet", "tag:hub"], stableId: "nLunaCNTRL" };

/** A tailscaled that knows saturn and luna, and records who it was asked about. */
const fakeWhois = () => {
  const asked: Array<string> = [];
  const whois: Whois = (address) => {
    asked.push(address);
    if (address === SATURN_IP) return Effect.succeedSome(saturn);
    if (address === LUNA_IP) return Effect.succeedSome(luna);
    return Effect.succeedNone;
  };
  return { whois, asked };
};
const unavailableWhois: Whois = () =>
  Effect.fail(new TailnetWhoisUnavailable({ message: "connect ENOENT" }));

const tailnetHost = { host: "saturn.example.ts.net" };
const direct = (remoteAddress: string): RequestTransport => ({ _tag: "Direct", remoteAddress });
const proxied = (clientHeader: string | undefined): RequestTransport => ({
  _tag: "Proxied",
  clientHeader,
});

const decide = (input: {
  readonly transport: RequestTransport;
  readonly headers?: Readonly<Record<string, string | undefined>>;
  readonly clients?: ReadonlyArray<string>;
  readonly whois: Whois;
}) =>
  trustedClientNode({
    transport: input.transport,
    headers: input.headers ?? tailnetHost,
    clients: input.clients ?? ["saturn"],
    whois: input.whois,
  });

it.effect("trusts a declared node that connects over the tailnet", () =>
  Effect.gen(function* () {
    const { whois } = fakeWhois();
    const node = yield* decide({ transport: direct(SATURN_IP), whois });
    expect(Option.getOrNull(node)?.name).toBe("saturn");
  }),
);

it.effect("trusts a declared node the local proxy names", () =>
  Effect.gen(function* () {
    const { whois } = fakeWhois();
    const node = yield* decide({ transport: proxied(SATURN_IP), whois });
    expect(Option.getOrNull(node)?.name).toBe("saturn");
  }),
);

it.effect("trusts every node carrying a declared tag", () =>
  Effect.gen(function* () {
    const { whois } = fakeWhois();
    const node = yield* decide({ transport: direct(LUNA_IP), clients: ["tag:hub"], whois });
    expect(Option.getOrNull(node)?.name).toBe("luna");
  }),
);

it.effect("does not trust a tailnet node that is not declared", () =>
  Effect.gen(function* () {
    const { whois } = fakeWhois();
    const node = yield* decide({ transport: direct(LUNA_IP), whois });
    expect(Option.isNone(node)).toBe(true);
  }),
);

it.effect("ignores a client header that did not come over the proxy socket", () =>
  Effect.gen(function* () {
    const { whois, asked } = fakeWhois();
    // Over TCP the transport carries only the connection's own address; the header is never read.
    const fromLoopback = yield* decide({
      transport: direct("127.0.0.1"),
      headers: { ...tailnetHost, "t3-tailnet-client": SATURN_IP },
      whois,
    });
    const fromLuna = yield* decide({
      transport: direct(`::ffff:${LUNA_IP}`),
      headers: { ...tailnetHost, "t3-tailnet-client": SATURN_IP },
      whois,
    });
    expect(Option.isNone(fromLoopback)).toBe(true);
    expect(Option.isNone(fromLuna)).toBe(true);
    expect(asked).toEqual([LUNA_IP]);
  }),
);

it.effect("refuses a proxied request whose client header is missing or not one address", () =>
  Effect.gen(function* () {
    const { whois, asked } = fakeWhois();
    for (const header of [undefined, "", `${LUNA_IP}, ${SATURN_IP}`, "saturn", "192.168.1.4"]) {
      const node = yield* decide({ transport: proxied(header), whois });
      expect(Option.isNone(node)).toBe(true);
    }
    expect(asked).toEqual([]);
  }),
);

it.effect("trusts nobody when tailscaled cannot be asked", () =>
  Effect.gen(function* () {
    const node = yield* decide({ transport: direct(SATURN_IP), whois: unavailableWhois });
    expect(Option.isNone(node)).toBe(true);
  }),
);

it.effect("trusts nobody when no client is declared", () =>
  Effect.gen(function* () {
    const { whois, asked } = fakeWhois();
    const node = yield* decide({ transport: direct(SATURN_IP), clients: [], whois });
    expect(Option.isNone(node)).toBe(true);
    expect(asked).toEqual([]);
  }),
);

it.effect("keeps other sites' pages and rebound names off tailnet trust", () =>
  Effect.gen(function* () {
    const { whois } = fakeWhois();
    const refused = [
      { host: "evil.example.com" },
      { host: "localhost:3773" },
      { ...tailnetHost, origin: "https://evil.example.com" },
      { ...tailnetHost, "sec-fetch-site": "cross-site" },
    ];
    for (const headers of refused) {
      expect(mayRideTailnetTrust(headers)).toBe(false);
      const node = yield* decide({ transport: direct(SATURN_IP), headers, whois });
      expect(Option.isNone(node)).toBe(true);
    }
    expect(mayRideTailnetTrust({ ...tailnetHost, origin: "https://saturn.example.ts.net" })).toBe(
      true,
    );
    expect(mayRideTailnetTrust({ host: `${SATURN_IP}:3773` })).toBe(true);
  }),
);

it("never asks tailscaled about loopback or LAN addresses", () => {
  expect(Option.isNone(tailnetAddressOf(direct("::1")))).toBe(true);
  expect(Option.isNone(tailnetAddressOf(direct("192.168.178.24")))).toBe(true);
  expect(tailnetAddressOf(direct("fd7a:115c:a1e0::62e:dc29"))).toEqual(
    Option.some("fd7a:115c:a1e0::62e:dc29"),
  );
});

const serveFakeTailscaled = (handler: NodeHttp.RequestListener) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly socketPath: string; readonly server: NodeHttp.Server }>((resume) => {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-tailscaled-"));
      const socketPath = NodePath.join(dir, "tailscaled.sock");
      const server = NodeHttp.createServer(handler);
      server.listen(socketPath, () => resume(Effect.succeed({ socketPath, server })));
    }),
    ({ server, socketPath }) =>
      Effect.sync(() => {
        server.close();
        NodeFS.rmSync(NodePath.dirname(socketPath), { recursive: true, force: true });
      }),
  );

it.effect("reads the node name and tags from tailscaled's whois", () =>
  Effect.gen(function* () {
    const { socketPath } = yield* serveFakeTailscaled((request, response) => {
      const address = new URL(request.url ?? "/", "http://x").searchParams.get("addr");
      if (address !== SATURN_IP) {
        response.writeHead(404).end("no match for IP:port");
        return;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          Node: {
            Name: "saturn.example.ts.net.",
            StableID: "nSaturnCNTRL",
            Tags: ["tag:fleet"],
          },
          UserProfile: { LoginName: "tagged-devices" },
        }),
      );
    });
    const whois = localApiWhois(socketPath);
    expect(yield* whois(SATURN_IP)).toEqual(Option.some(saturn));
    expect(Option.isNone(yield* whois(LUNA_IP))).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect("fails, rather than answering, when tailscaled is not there", () =>
  Effect.gen(function* () {
    const failed = yield* localApiWhois("/nonexistent/tailscaled.sock")(SATURN_IP).pipe(
      Effect.flip,
    );
    expect(failed._tag).toBe("TailnetWhoisUnavailable");
  }),
);
