// oxlint-disable effecttsgo/node-builtin-import -- A second listener for the same Node HTTP server.
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import type { TailnetConfigFile } from "./TailnetConfig.ts";

/** Connections accepted on the declared proxy socket. Only these may name a tailnet client. */
const proxied = new WeakSet<object>();

export const isProxiedConnection = (socket: object) => proxied.has(socket);

/**
 * Serves `server` on the declared Unix socket as well as its TCP port. Who may connect is up to
 * the socket's directory (the NixOS module makes it the proxy's group only), so a request that
 * names a client here comes from that proxy, and a request over TCP never names one.
 */
export const attachProxySocket = <S extends NodeHttp.Server>(
  server: S,
  config: TailnetConfigFile | undefined,
): S => {
  const path = config?.proxySocket;
  if (path === undefined) return server;
  const listener = NodeNet.createServer((socket) => {
    proxied.add(socket);
    server.emit("connection", socket);
  });
  server.once("listening", () => {
    // A socket file left by a server that died is in the way; nothing else lives at this path.
    NodeFS.rmSync(path, { force: true });
    listener.listen(path, () => {
      // Group-writable, so the proxy reaches it through the directory's group.
      NodeFS.chmodSync(path, 0o660);
    });
  });
  listener.on("error", (cause) => server.emit("error", cause));
  server.once("close", () => {
    listener.close();
    NodeFS.rmSync(path, { force: true });
  });
  return server;
};
