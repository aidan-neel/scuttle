import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { readIfExists, writePrivateFile } from "./privateFile.ts";
import { parseToken, signWith } from "./secretToken.ts";

/** Marks a 401 as one of ours rather than another program's. */
export const AUTH_CHALLENGE = 'Bearer realm="scuttle"';
export const HEALTH_PATH = "/healthz";
export const LOGIN_PATH = "/auth/login";
export const LOGIN_CODE_PATH = "/api/auth/login-code";
export const PEER_TOKEN_PATH = "/api/auth/peer-token";
export const SERVER_TOKEN_FILE = "server-token";

export const serverTokenPath = (dataDir: string): string =>
  NodePath.join(dataDir, SERVER_TOKEN_FILE);

export const readServerToken = (dataDir: string): string | null => {
  try {
    return parseToken(readIfExists(serverTokenPath(dataDir)));
  } catch {
    return null;
  }
};

/** Call this once the port is bound, so a start that fails never replaces a live server's token. */
export const publishServerToken = (dataDir: string, token: string): void => {
  NodeFS.mkdirSync(dataDir, { recursive: true });
  writePrivateFile(serverTokenPath(dataDir), `${token}\n`);
};

export const withdrawServerToken = (dataDir: string, token: string): void => {
  if (readServerToken(dataDir) !== token) return;
  NodeFS.rmSync(serverTokenPath(dataDir), { force: true });
};

/** The token agents get for their REST bridge. It opens only the routes in `isAgentRoute`. */
export const agentTokenFor = (serverToken: string): string =>
  signWith(serverToken, "scuttle-agent-bridge-v1");

/** What an agent's shell needs to call Scuttle. */
export const agentBridgeEnv = (baseUrl: string, serverToken: string) => ({
  SCUTTLE_API_URL: baseUrl,
  // Codex drops variables named TOKEN, KEY, or SECRET from the shell it starts.
  SCUTTLE_API_AUTH: `Authorization: Bearer ${agentTokenFor(serverToken)}`,
});

export const isAgentRoute = (method: string, pathname: string): boolean => {
  if (/^\/api\/(?:agents|delegations|model-tiers)(?:\/|$)/.test(pathname)) return true;
  return method === "GET" && /^\/api\/(?:providers|skills)$/.test(pathname);
};

export const loginUrl = (baseUrl: string, token: string): string =>
  `${baseUrl.replace(/\/+$/, "")}${LOGIN_PATH}?token=${token}`;
