import { BOTS_MCP_PATH, type BotsMcpConnection } from "@scuttle/contracts";
import type { BotMessaging } from "../services/botMessaging.ts";
import {
  botsMcpPaths,
  ensureBotsMcpToken,
  makeBotsMcpTokenVerifier,
  removeBotsMcpDiscovery,
  writeBotsMcpDiscovery,
} from "./botsMcpAuth.ts";
import { createBotsMcpHandler } from "./botsMcpServer.ts";

const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", "[::]"]);

/** The URL a local client dials, which is loopback even when the server listens everywhere. */
export const botsMcpUrl = (host: string, port: number): string => {
  const dialHost = WILDCARD_HOSTS.has(host) ? "127.0.0.1" : host;
  const urlHost = dialHost.includes(":") && !dialHost.startsWith("[") ? `[${dialHost}]` : dialHost;
  return `http://${urlHost}:${port}${BOTS_MCP_PATH}`;
};

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const startBotsMcp = (options: {
  readonly dataDir: string;
  readonly bots: BotMessaging;
  readonly warn: (message: string) => void;
  readonly pid?: number;
}) => {
  const { dataDir, warn } = options;
  const paths = botsMcpPaths(dataDir);
  const pid = options.pid ?? process.pid;
  let url = "";

  try {
    ensureBotsMcpToken(dataDir);
  } catch (error) {
    warn(`Scuttleheads MCP is off: could not create ${paths.tokenPath} (${describe(error)}).`);
  }

  const handler = createBotsMcpHandler({
    verifyAuthorization: makeBotsMcpTokenVerifier(paths.tokenPath),
    bots: options.bots,
  });

  return {
    handler,
    connection: (): BotsMcpConnection => ({
      url,
      tokenPath: paths.tokenPath,
      discoveryPath: paths.discoveryPath,
    }),
    announce: (host: string, port: number) => {
      url = botsMcpUrl(host, port);
      try {
        writeBotsMcpDiscovery(dataDir, { url, pid, now: new Date() });
      } catch (error) {
        warn(`Could not write ${paths.discoveryPath} (${describe(error)}).`);
      }
    },
    withdraw: () => removeBotsMcpDiscovery(dataDir, pid),
  };
};
