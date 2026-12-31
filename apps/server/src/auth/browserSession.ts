import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { readIfExists, writePrivateFile } from "./privateFile.ts";
import { createToken, parseToken, sameSecret, signWith } from "./secretToken.ts";

const SESSION_KEY_FILE = "browser-session-key";
export const SESSION_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/** Kept across launches, so an open tab still works after an update restarts the server. */
export const loadSessionKey = (dataDir: string): string => {
  const path = NodePath.join(dataDir, SESSION_KEY_FILE);
  const existing = parseToken(readIfExists(path));
  if (existing !== null) return existing;

  const key = createToken();
  NodeFS.mkdirSync(dataDir, { recursive: true });
  writePrivateFile(path, `${key}\n`);
  return key;
};

const cookieValue = (header: string | null, name: string): string | null => {
  for (const pair of (header ?? "").split(";")) {
    const split = pair.indexOf("=");
    if (split !== -1 && pair.slice(0, split).trim() === name) return pair.slice(split + 1).trim();
  }
  return null;
};

/** Browsers share cookies between ports, so each server names its own. */
const cookieName = (port: number) => `scuttle_session_${port}`;

export const makeBrowserSessions = (key: string, now: () => number = Date.now) => ({
  isSignedIn: (cookieHeader: string | null, port: number): boolean => {
    const match = /^(\d{1,16})\.([\w-]+)$/.exec(cookieValue(cookieHeader, cookieName(port)) ?? "");
    if (match === null) return false;
    const [, expires = "", signature = ""] = match;
    return Number(expires) > now() && sameSecret(signature, signWith(key, expires));
  },
  setCookie: (port: number): string => {
    const expires = String(now() + SESSION_LIFETIME_MS);
    const maxAge = SESSION_LIFETIME_MS / 1000;
    return `${cookieName(port)}=${expires}.${signWith(key, expires)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  },
});
