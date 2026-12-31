import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { BOTS_MCP_PATH, GovernanceSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { agentTokenFor, readServerToken, serverTokenPath } from "../../src/auth/serverToken.ts";
import { type ScuttleServerHandle, startScuttleServer } from "../../src/server.ts";
import { removeDir } from "../support/removeDir.ts";
import { bearer } from "../support/signedIn.ts";

const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-auth-"));
const dataDir = NodePath.join(root, "data");
const webDistDir = NodePath.join(root, "web");
let server: ScuttleServerHandle;

const boot = () => startScuttleServer({ port: 0, dataDir, dbPath: ":memory:", webDistDir });

beforeAll(async () => {
  NodeFS.mkdirSync(webDistDir);
  NodeFS.writeFileSync(
    NodePath.join(webDistDir, "index.html"),
    "<!doctype html><title>App</title>",
  );
  server = await boot();
});
afterAll(async () => {
  await server.stop();
  removeDir(root);
});

const get = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  fetch(server.url + path, { method, headers, redirect: "manual" });
const status = async (path: string, headers?: Record<string, string>, method?: string) =>
  (await get(path, headers, method)).status;

const signIn = async (token: string) => {
  const response = await get(`/auth/login?token=${token}`);
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { response, cookie };
};

const socket = (path: string, headers: Record<string, string> = {}) =>
  new Promise<"open" | "refused">((resolve) => {
    const ws: WebSocket = Reflect.construct(WebSocket, [
      server.url.replace("http", "ws") + path,
      { headers },
    ]);
    ws.addEventListener("open", () => {
      resolve("open");
      ws.close();
    });
    ws.addEventListener("error", () => resolve("refused"));
    ws.addEventListener("close", () => resolve("refused"));
  });

describe("server token", () => {
  it("is written to a private file for this launch", () => {
    expect(readServerToken(dataDir)).toBe(server.authToken);
    expect(NodeFS.statSync(serverTokenPath(dataDir)).mode & 0o777).toBe(0o600);
  });

  it("is required on every API route", async () => {
    for (const path of [
      "/api",
      "/api/health",
      "/api/capabilities",
      "/api/governance",
      "/api/governance/handled",
      "/api/model-stack/presets",
      "/api/projects/p/worktrees/slots",
      "/api/projects/p/worktree-config",
      "/api/reviews/r/proof",
      "/api/nothing",
    ]) {
      const response = await get(path);
      expect([path, response.status]).toEqual([path, 401]);
      expect(response.headers.get("www-authenticate")).toBe('Bearer realm="scuttle"');
    }
    expect(await status("/api/capabilities", bearer("x".repeat(43)))).toBe(401);
    expect(await status(`/api/capabilities?token=${server.authToken}`)).toBe(401);
    expect(await status("/api/capabilities", bearer(server.authToken))).toBe(200);
  });

  it("is required on every WebSocket", async () => {
    for (const path of ["/ws", "/ws/voice", "/anything"])
      expect([path, await socket(path)]).toEqual([path, "refused"]);
    expect(await socket("/ws", bearer(server.authToken))).toBe("open");
  });

  it("does not guard health, which tells nothing about the machine", async () => {
    const response = await get("/healthz");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("leaves routes that check their own credentials to do so", async () => {
    for (const path of ["/mcp", BOTS_MCP_PATH]) {
      const response = await get(path, { "content-type": "application/json" }, "POST");
      expect([path, response.headers.get("www-authenticate")]).not.toEqual([
        path,
        'Bearer realm="scuttle"',
      ]);
      expect([path, response.ok]).toEqual([path, false]);
      expect([path, await status(path, { host: "evil.example" }, "POST")]).toEqual([path, 403]);
    }
  });
});

describe("other websites", () => {
  it("get 403 even with a valid token or session", async () => {
    const { cookie } = await signIn(server.authToken);
    for (const auth of [bearer(server.authToken), { cookie }]) {
      expect(await status("/api/capabilities", { ...auth, host: "rebound.example" })).toBe(403);
      expect(await status("/api/capabilities", { ...auth, origin: "https://evil.example" })).toBe(
        403,
      );
      expect(await status("/api/capabilities", { ...auth, "sec-fetch-site": "cross-site" })).toBe(
        403,
      );
      expect(await socket("/ws", { ...auth, origin: "https://evil.example" })).toBe("refused");
      expect(await socket("/ws", { ...auth, host: "rebound.example" })).toBe("refused");
    }
    expect(await status("/healthz", { host: "rebound.example" })).toBe(403);
    expect(await status("/", { host: "rebound.example" })).toBe(403);
  });

  it("get no CORS headers", async () => {
    const response = await get("/api/capabilities", {
      ...bearer(server.authToken),
      origin: server.url,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("browser sign-in", () => {
  it("trades the token for a cookie that opens the page, the API and the socket", async () => {
    const { response, cookie } = await signIn(server.authToken);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(cookie).not.toContain(server.authToken);

    const page = await get("/", { cookie });
    expect(await page.text()).toContain("<title>App</title>");
    expect(page.headers.get("set-cookie")).toStartWith("scuttle_session_");
    expect(await status("/api/capabilities", { cookie, origin: server.url })).toBe(200);
    expect(await socket("/ws", { cookie, origin: server.url })).toBe("open");
  });

  it("shows how to sign in instead of the app", async () => {
    for (const path of ["/", "/threads/abc"]) {
      const response = await get(path);
      expect(response.status).toBe(401);
      expect(await response.text()).toContain("scuttle open");
    }
    expect((await signIn("wrong")).response.status).toBe(401);
    expect((await signIn("")).response.status).toBe(401);
    expect(await status(`/auth/login?token=${server.authToken}`, {}, "POST")).toBe(405);
  });

  it("accepts a one-time code once", async () => {
    const issued = await get("/api/auth/login-code", bearer(server.authToken), "POST");
    const { code } = Schema.decodeUnknownSync(Schema.Struct({ code: Schema.String }))(
      await issued.json(),
    );
    expect((await signIn(code)).response.status).toBe(303);
    expect((await signIn(code)).response.status).toBe(401);
  });

  it("keeps secrets away from a browser session", async () => {
    const { cookie } = await signIn(server.authToken);
    expect(await status("/api/auth/peer-token", { cookie })).toBe(403);
    expect(await status("/api/auth/login-code", { cookie }, "POST")).toBe(403);
    const peer = await get("/api/auth/peer-token", bearer(server.authToken));
    expect(await peer.json()).toEqual({ token: server.authToken });
    expect(peer.headers.get("cache-control")).toBe("no-store");
  });
});

describe("agent token", () => {
  it("opens the agent bridge and nothing else", async () => {
    const agent = bearer(agentTokenFor(server.authToken));
    expect(await status("/api/model-tiers", agent)).toBe(200);
    expect(await status("/api/capabilities", agent)).toBe(403);
    expect(await status("/api/governance", agent, "PATCH")).toBe(403);
    expect(await status("/api/auth/peer-token", agent)).toBe(403);
    expect(await socket("/ws", agent)).toBe("refused");
  });
});

describe("governance routes", () => {
  const settings = async (response: Response) =>
    Schema.decodeUnknownSync(GovernanceSettings)(await response.json());
  const patch = (body: unknown) =>
    fetch(`${server.url}/api/governance`, {
      method: "PATCH",
      headers: { ...bearer(server.authToken), "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("reads and changes the caps, and refuses a bad value", async () => {
    const before = await settings(await get("/api/governance", bearer(server.authToken)));
    expect(before.runCaps).toEqual({
      maxSpendUsd: 25,
      maxTurns: 60,
      maxReviewRounds: 3,
      maxConcurrentWorkers: 4,
    });

    const runCaps = { ...before.runCaps, maxTurns: 10 };
    expect((await settings(await patch({ runCaps }))).runCaps).toEqual(runCaps);
    expect((await patch({ runCaps: { ...runCaps, maxTurns: -1 } })).status).toBe(400);
    expect(
      (await settings(await get("/api/governance", bearer(server.authToken)))).runCaps,
    ).toEqual(runCaps);
  });

  it("answers 404 for a run that doesn't exist", async () => {
    expect(await status("/api/governance/runs/missing", bearer(server.authToken))).toBe(404);
  });
});

describe("a restart", () => {
  it("replaces the token, removes its file on stop, and keeps browsers signed in", async () => {
    const { cookie } = await signIn(server.authToken);
    const old = server.authToken;
    const { port } = server;
    await server.stop();
    expect(NodeFS.existsSync(serverTokenPath(dataDir))).toBe(false);

    server = await boot();
    expect(server.authToken).not.toBe(old);
    expect(await status("/api/capabilities", bearer(old))).toBe(401);
    const renamed = cookie.replace(`_${port}=`, `_${server.port}=`);
    expect(await status("/api/capabilities", { cookie: renamed })).toBe(200);
  });
});
