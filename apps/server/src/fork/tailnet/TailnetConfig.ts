// oxlint-disable effecttsgo/node-builtin-import -- Read once at startup, before any service exists.
import * as NodeFS from "node:fs";

import { AuthMcpClientAccess } from "@t3tools/contracts/auth";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A MagicDNS host label, the first part of a node's tailnet name. */
export const TailnetNodeName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
);
export type TailnetNodeName = typeof TailnetNodeName.Type;

/** An ACL tag, as Tailscale writes it. */
export const TailnetTag = Schema.String.check(Schema.isPattern(/^tag:[A-Za-z0-9][A-Za-z0-9-]*$/));
export type TailnetTag = typeof TailnetTag.Type;

/** Who may use this server as its owner: a node by name, or every node carrying a tag. */
export const TailnetClient = Schema.Union([TailnetNodeName, TailnetTag]);
export type TailnetClient = typeof TailnetClient.Type;

export const TailnetLink = Schema.Struct({
  /** The node the peer runs on. Its offers are recognised by this name. */
  node: TailnetNodeName,
  /** Where the peer answers, tried in order, as `t3 environment link` takes them. */
  urls: Schema.NonEmptyArray(TrimmedNonEmptyString),
  access: AuthMcpClientAccess,
});
export type TailnetLink = typeof TailnetLink.Type;

export const TailnetConfigFile = Schema.Struct({
  tailscaledSocket: Schema.String.pipe(
    Schema.withDecodingDefault(Effect.succeed("/var/run/tailscale/tailscaled.sock")),
  ),
  trustedClients: Schema.Array(TailnetClient).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  /**
   * A Unix socket for a reverse proxy on this host. Requests over it name their tailnet client
   * in `t3-tailnet-client`; nothing else does, so only who can open the socket can name one.
   */
  proxySocket: Schema.optionalKey(TrimmedNonEmptyString),
  links: Schema.Array(TailnetLink).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type TailnetConfigFile = typeof TailnetConfigFile.Type;

const decodeConfigJson = Schema.decodeUnknownEffect(Schema.fromJsonString(TailnetConfigFile));

/** The declared tailnet, or undefined where nothing is declared and the feature is off. */
export class TailnetConfig extends Context.Reference<TailnetConfigFile | undefined>(
  "t3/fork/tailnet/TailnetConfig",
  { defaultValue: () => undefined },
) {}

const CONFIG_ENV = "T3CODE_TAILNET_CONFIG";

export class TailnetConfigError extends Schema.TaggedError<TailnetConfigError>()(
  "TailnetConfigError",
  { message: Schema.String, cause: Schema.Defect() },
) {}

const load = Effect.fn("TailnetConfig.load")(function* (path: string) {
  const raw = yield* Effect.try({
    try: () => NodeFS.readFileSync(path, "utf8"),
    catch: (cause) =>
      new TailnetConfigError({ message: `${CONFIG_ENV}: cannot read ${path}`, cause }),
  });
  return yield* decodeConfigJson(raw).pipe(
    Effect.mapError(
      (cause) => new TailnetConfigError({ message: `${CONFIG_ENV}: ${path} is invalid`, cause }),
    ),
  );
});

/**
 * Reads `T3CODE_TAILNET_CONFIG`. A path that does not read or decode fails startup: a server
 * that silently dropped its trust list would leave the fleet pairing by hand without saying why.
 */
export const layerFromEnv = Layer.effect(
  TailnetConfig,
  Effect.gen(function* () {
    const path = yield* Config.String(CONFIG_ENV).pipe(Config.option);
    if (Option.isNone(path)) return undefined;
    const config = yield* load(path.value).pipe(Effect.orDie);
    yield* Effect.logInfo("Tailnet trust is declared.", {
      trustedClients: config.trustedClients,
      links: config.links.map((link) => link.node),
      proxySocket: config.proxySocket ?? null,
    });
    return config;
  }),
);
