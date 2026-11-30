import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TailnetConfigFile } from "./TailnetConfig.ts";

const decode = Schema.decodeUnknownEffect(TailnetConfigFile);

it.effect("fills in tailscaled's socket and empty lists", () =>
  Effect.gen(function* () {
    const config = yield* decode({});
    expect(config).toEqual({
      tailscaledSocket: "/var/run/tailscale/tailscaled.sock",
      trustedClients: [],
      links: [],
    });
  }),
);

it.effect("refuses clients that are neither a MagicDNS name nor a tag", () =>
  Effect.gen(function* () {
    for (const client of ["Saturn", "saturn.example.ts.net", "100.112.11.110", "tag:", "*"]) {
      const result = yield* decode({ trustedClients: [client] }).pipe(Effect.result);
      expect(result._tag, client).toBe("Failure");
    }
    const ok = yield* decode({ trustedClients: ["saturn", "tag:t3-client"] });
    expect(ok.trustedClients).toEqual(["saturn", "tag:t3-client"]);
  }),
);

it.effect("refuses a link without addresses or with an unknown access level", () =>
  Effect.gen(function* () {
    const noUrls = yield* decode({
      links: [{ node: "luna", urls: [], access: "full-access" }],
    }).pipe(Effect.result);
    const badAccess = yield* decode({
      links: [{ node: "luna", urls: ["https://luna.example.ts.net"], access: "root" }],
    }).pipe(Effect.result);
    expect(noUrls._tag).toBe("Failure");
    expect(badAccess._tag).toBe("Failure");
  }),
);
