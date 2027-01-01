import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  loadSessionKey,
  makeBrowserSessions,
  SESSION_LIFETIME_MS,
} from "../../src/auth/browserSession.ts";
import { LOGIN_CODE_LIFETIME_MS, makeLoginCodes } from "../../src/auth/loginCodes.ts";
import { bearerToken, createToken, parseToken } from "../../src/auth/secretToken.ts";
import {
  agentBridgeEnv,
  agentTokenFor,
  isAgentRoute,
  publishServerToken,
  readServerToken,
  serverTokenPath,
  withdrawServerToken,
} from "../../src/auth/serverToken.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();
const modeOf = (path: string) => NodeFS.statSync(path).mode & 0o777;

describe("server token file", () => {
  it("is readable by its owner only, also when it replaces a loose file", () => {
    const dir = NodePath.join(dirs.make("scuttle-token-"), "data");
    const token = createToken();
    publishServerToken(dir, token);
    expect(modeOf(serverTokenPath(dir))).toBe(0o600);
    expect(readServerToken(dir)).toBe(token);

    NodeFS.chmodSync(serverTokenPath(dir), 0o644);
    const next = createToken();
    publishServerToken(dir, next);
    expect(modeOf(serverTokenPath(dir))).toBe(0o600);
    expect(readServerToken(dir)).toBe(next);
    expect(NodeFS.readdirSync(dir)).toEqual(["server-token"]);
  });

  it("is withdrawn only by the server that wrote it", () => {
    const dir = dirs.make("scuttle-token-");
    const [old, current] = [createToken(), createToken()];
    publishServerToken(dir, current);
    withdrawServerToken(dir, old);
    expect(readServerToken(dir)).toBe(current);
    withdrawServerToken(dir, current);
    expect(NodeFS.existsSync(serverTokenPath(dir))).toBe(false);
    expect(readServerToken(dir)).toBeNull();
  });

  it("ignores a file that holds no token", () => {
    const dir = dirs.make("scuttle-token-");
    NodeFS.writeFileSync(serverTokenPath(dir), "short\n");
    expect(readServerToken(dir)).toBeNull();
  });
});

describe("token text", () => {
  it("creates long, distinct tokens and reads bearer headers strictly", () => {
    const token = createToken();
    expect(token).toHaveLength(43);
    expect(createToken()).not.toBe(token);
    expect(parseToken(` ${token}\n`)).toBe(token);
    expect(parseToken(`${token} ${token}`)).toBeNull();

    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken(`bearer ${token}`)).toBe(token);
    for (const header of [null, "", token, `Basic ${token}`, `Bearer ${token} extra`])
      expect(bearerToken(header)).toBeNull();
  });
});

describe("agent token", () => {
  it("differs from the server token and never travels in a variable named for a secret", () => {
    const token = createToken();
    const env = agentBridgeEnv("http://127.0.0.1:4310", token);
    expect(env.SCUTTLE_API_AUTH).toBe(`Authorization: Bearer ${agentTokenFor(token)}`);
    expect(JSON.stringify(env)).not.toContain(token);
    for (const name of Object.keys(env)) expect(name).not.toMatch(/TOKEN|KEY|SECRET/);
  });

  it("opens only the routes the agent bridge uses", () => {
    expect(isAgentRoute("POST", "/api/agents")).toBe(true);
    expect(isAgentRoute("POST", "/api/delegations/abc/steer")).toBe(true);
    expect(isAgentRoute("GET", "/api/providers")).toBe(true);
    expect(isAgentRoute("POST", "/api/providers")).toBe(false);
    for (const path of ["/api/agentsx", "/api/threads", "/api/governance", "/api/auth/peer-token"])
      expect([path, isAgentRoute("GET", path)]).toEqual([path, false]);
  });
});

describe("login codes", () => {
  it("work once and expire", () => {
    let now = 1_000;
    const codes = makeLoginCodes(() => now);
    const code = codes.issue();
    expect(codes.redeem(code)).toBe(true);
    expect(codes.redeem(code)).toBe(false);
    expect(codes.redeem("")).toBe(false);

    const late = codes.issue();
    now += LOGIN_CODE_LIFETIME_MS;
    expect(codes.redeem(late)).toBe(false);
  });

  it("drops the oldest code instead of growing", () => {
    const codes = makeLoginCodes();
    const first = codes.issue();
    const rest = Array.from({ length: 32 }, () => codes.issue());
    expect(codes.redeem(first)).toBe(false);
    expect(rest.every((code) => codes.redeem(code))).toBe(true);
  });
});

describe("browser sessions", () => {
  const cookieOf = (header: string) => header.slice(0, header.indexOf(";"));

  it("keeps its key across launches, private to the owner", () => {
    const dir = dirs.make("scuttle-session-");
    const key = loadSessionKey(dir);
    expect(loadSessionKey(dir)).toBe(key);
    expect(modeOf(NodePath.join(dir, "browser-session-key"))).toBe(0o600);
  });

  it("signs a cookie that scripts can't read, for one port, until it expires", () => {
    let now = 1_000;
    const sessions = makeBrowserSessions(createToken(), () => now);
    const header = sessions.setCookie(4310);
    expect(header).toMatch(/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=7776000$/);

    const cookie = cookieOf(header);
    expect(sessions.isSignedIn(`theme=dark; ${cookie}`, 4310)).toBe(true);
    expect(sessions.isSignedIn(cookie, 4311)).toBe(false);
    expect(makeBrowserSessions(createToken(), () => now).isSignedIn(cookie, 4310)).toBe(false);
    now += SESSION_LIFETIME_MS;
    expect(sessions.isSignedIn(cookie, 4310)).toBe(false);
  });

  it("rejects a cookie with a changed expiry", () => {
    const sessions = makeBrowserSessions(createToken());
    const [name, value = ""] = cookieOf(sessions.setCookie(4310)).split("=");
    const signature = value.slice(value.indexOf(".") + 1);
    expect(sessions.isSignedIn(`${name}=9999999999999.${signature}`, 4310)).toBe(false);
    expect(sessions.isSignedIn(null, 4310)).toBe(false);
  });
});
