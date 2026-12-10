import * as Schema from "effect/Schema";

export const BOTS_MCP_PATH = "/mcp/bots";

export const BOTS_MCP_DIR = "mcp";
export const BOTS_MCP_TOKEN_FILE = "bots-token";
export const BOTS_MCP_DISCOVERY_FILE = "bots.json";

/** Rewritten on every server start so a client always finds the current port. */
export const BotsMcpDiscovery = Schema.Struct({
  version: Schema.Literal(1),
  url: Schema.String.check(Schema.isPattern(/^https?:\/\//)),
  tokenPath: Schema.String.check(Schema.isMinLength(1)),
  pid: Schema.Number.check(Schema.isInt()),
  writtenAt: Schema.String,
});
export type BotsMcpDiscovery = typeof BotsMcpDiscovery.Type;

export const BotsMcpConnection = Schema.Struct({
  url: Schema.String,
  tokenPath: Schema.String,
  discoveryPath: Schema.String,
});
export type BotsMcpConnection = typeof BotsMcpConnection.Type;
