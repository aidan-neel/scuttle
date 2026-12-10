import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  BOTS_MCP_DIR,
  BOTS_MCP_DISCOVERY_FILE,
  BOTS_MCP_TOKEN_FILE,
  BotsMcpDiscovery,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;

export interface BotsMcpPaths {
  readonly dir: string;
  readonly tokenPath: string;
  readonly discoveryPath: string;
}

export const botsMcpPaths = (dataDir: string): BotsMcpPaths => {
  const dir = NodePath.join(dataDir, BOTS_MCP_DIR);
  return {
    dir,
    tokenPath: NodePath.join(dir, BOTS_MCP_TOKEN_FILE),
    discoveryPath: NodePath.join(dir, BOTS_MCP_DISCOVERY_FILE),
  };
};

const ensurePrivateDir = (dir: string): void => {
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(dir, 0o700);
};

/** Writes through a temp file so a reader never sees half a file, with owner-only access. */
const writePrivateFile = (path: string, text: string): void => {
  ensurePrivateDir(NodePath.dirname(path));
  const temp = `${path}.${NodeCrypto.randomUUID()}.tmp`;
  const fd = NodeFS.openSync(temp, "wx", 0o600);
  try {
    NodeFS.writeSync(fd, text);
  } finally {
    NodeFS.closeSync(fd);
  }
  NodeFS.renameSync(temp, path);
  NodeFS.chmodSync(path, 0o600);
};

const readIfExists = (path: string): string | null => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
};

export const readBotsMcpToken = (tokenPath: string): string | null => {
  const token = readIfExists(tokenPath)?.trim() ?? null;
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
};

export const rotateBotsMcpToken = (dataDir: string): string => {
  const token = NodeCrypto.randomBytes(32).toString("base64url");
  writePrivateFile(botsMcpPaths(dataDir).tokenPath, `${token}\n`);
  return token;
};

export const ensureBotsMcpToken = (dataDir: string): void => {
  const { tokenPath } = botsMcpPaths(dataDir);
  if (readBotsMcpToken(tokenPath) === null) {
    rotateBotsMcpToken(dataDir);
    return;
  }
  NodeFS.chmodSync(tokenPath, 0o600);
};

const digest = (text: string): Buffer => NodeCrypto.createHash("sha256").update(text).digest();

const bearerToken = (authorization: string | null): string | null => {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? "");
  return match?.[1] ?? null;
};

/**
 * Checks an `Authorization` header against the token file. The file is read again whenever it
 * changes, so `scuttle mcp rotate-token` takes effect without a restart.
 */
export const makeBotsMcpTokenVerifier = (tokenPath: string) => {
  let cached: { readonly stamp: string; readonly digest: Buffer | null } | null = null;

  const currentDigest = (): Buffer | null => {
    let stamp: string;
    try {
      const stat = NodeFS.statSync(tokenPath);
      stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch {
      return null;
    }
    if (cached?.stamp !== stamp) {
      const token = readBotsMcpToken(tokenPath);
      cached = { stamp, digest: token === null ? null : digest(token) };
    }
    return cached.digest;
  };

  return (authorization: string | null): boolean => {
    const presented = bearerToken(authorization);
    const expected = currentDigest();
    if (presented === null || expected === null) return false;
    return NodeCrypto.timingSafeEqual(digest(presented), expected);
  };
};

export const writeBotsMcpDiscovery = (
  dataDir: string,
  input: { readonly url: string; readonly pid: number; readonly now: Date },
): BotsMcpDiscovery => {
  const { tokenPath, discoveryPath } = botsMcpPaths(dataDir);
  const discovery: BotsMcpDiscovery = {
    version: 1,
    url: input.url,
    tokenPath,
    pid: input.pid,
    writtenAt: input.now.toISOString(),
  };
  writePrivateFile(discoveryPath, `${JSON.stringify(discovery, null, 2)}\n`);
  return discovery;
};

const decodeDiscovery = Schema.decodeUnknownSync(Schema.fromJsonString(BotsMcpDiscovery));

export const readBotsMcpDiscovery = (dataDir: string): BotsMcpDiscovery | null => {
  const { discoveryPath } = botsMcpPaths(dataDir);
  const text = readIfExists(discoveryPath);
  if (text === null) return null;
  try {
    return decodeDiscovery(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${discoveryPath} is not a valid Scuttle discovery file (${detail}). Restart Scuttle to rewrite it.`,
    );
  }
};

/** Removes the discovery file only when this process wrote it. */
export const removeBotsMcpDiscovery = (dataDir: string, pid: number): void => {
  try {
    if (readBotsMcpDiscovery(dataDir)?.pid !== pid) return;
    NodeFS.rmSync(botsMcpPaths(dataDir).discoveryPath, { force: true });
  } catch {
    // A malformed file is rewritten by the next start.
  }
};
