import type { ClientRequest, IncomingMessage } from "node:http";
import { isIP } from "node:net";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";
import type { ProxyOptions } from "vite";
import { readServerToken } from "../../server/src/auth/serverToken.ts";

const DEV_DATABASE = fileURLToPath(new URL("../../server/.scuttle/state.sqlite", import.meta.url));

/** Where the dev server keeps its token, found the way the server itself finds its data folder. */
export const devDataDir = (env: NodeJS.ProcessEnv): string =>
  env.SCUTTLE_DATA_DIR ?? NodePath.dirname(env.SCUTTLE_DB_PATH ?? DEV_DATABASE);

/** A name could be an attacker's that now resolves here, so only addresses and localhost count. */
const isLocalHost = (host: string | undefined): host is string => {
  const hostname = URL.parse(`http://${host}`)?.hostname.replace(/^\[|\]$/g, "") ?? "";
  return hostname === "localhost" || isIP(hostname) !== 0;
};

/**
 * Forwards API calls signed in as this machine's user. The page's own origin becomes the server's,
 * and any other origin passes through, so the server still refuses other websites.
 */
export const serverProxy = (target: string, dataDir: string): ProxyOptions => {
  const sign = (outgoing: ClientRequest, incoming: IncomingMessage) => {
    const { host, origin } = incoming.headers;
    if (!isLocalHost(host)) return;
    if (origin === `http://${host}`) outgoing.setHeader("origin", new URL(target).origin);

    const token = readServerToken(dataDir);
    if (token !== null && incoming.headers.authorization === undefined)
      outgoing.setHeader("authorization", `Bearer ${token}`);
  };

  return {
    target,
    ws: true,
    changeOrigin: true,
    configure: (proxy) => {
      proxy.on("proxyReq", sign);
      proxy.on("proxyReqWs", sign);
    },
  };
};
