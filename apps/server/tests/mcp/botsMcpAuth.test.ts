import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  botsMcpPaths,
  ensureBotsMcpToken,
  makeBotsMcpTokenVerifier,
  readBotsMcpDiscovery,
  readBotsMcpToken,
  rotateBotsMcpToken,
} from "../../src/mcp/botsMcpAuth.ts";
import { botsMcpUrl, startBotsMcp } from "../../src/mcp/botsMcpStartup.ts";
import type { BotMessaging } from "../../src/services/botMessaging.ts";
import { decodeRpcBody, decodeToolList, rpcRequest } from "../support/botsMcpClient.ts";

const fakeBots: BotMessaging = {
  listBots: () => Effect.succeed({ bots: [] }),
  readBot: () => Effect.die("unused"),
  messageBot: () => Effect.die("unused"),
};

const listRequest = (headers: Record<string, string>) => rpcRequest("tools/list", {}, headers);

const mode = (path: string) => NodeFS.statSync(path).mode & 0o777;

describe("Scuttleheads MCP token and discovery files", () => {
  let dataDir = "";
  beforeEach(() => {
    dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bots-auth-"));
  });
  afterEach(() => NodeFS.rmSync(dataDir, { recursive: true, force: true }));

  it("creates an owner-only token on first start and keeps it on the next", () => {
    const { dir, tokenPath } = botsMcpPaths(dataDir);
    ensureBotsMcpToken(dataDir);
    const first = readBotsMcpToken(tokenPath);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mode(tokenPath)).toBe(0o600);
    expect(mode(dir)).toBe(0o700);

    ensureBotsMcpToken(dataDir);
    expect(readBotsMcpToken(tokenPath)).toBe(first);
  });

  it("replaces a token file that holds no valid token", () => {
    const { tokenPath } = botsMcpPaths(dataDir);
    NodeFS.mkdirSync(NodePath.dirname(tokenPath), { recursive: true });
    NodeFS.writeFileSync(tokenPath, "short\n");
    ensureBotsMcpToken(dataDir);
    expect(readBotsMcpToken(tokenPath)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("accepts only the current token and picks up a rotated one without a restart", () => {
    const { tokenPath } = botsMcpPaths(dataDir);
    const verify = makeBotsMcpTokenVerifier(tokenPath);
    expect(verify("Bearer anything-at-all-before-the-file-exists-xx")).toBe(false);

    ensureBotsMcpToken(dataDir);
    const token = readBotsMcpToken(tokenPath)!;
    expect(verify(null)).toBe(false);
    expect(verify("")).toBe(false);
    expect(verify(token)).toBe(false);
    expect(verify(`Bearer ${token}x`)).toBe(false);
    expect(verify(`Bearer ${token}`)).toBe(true);
    expect(verify(`bearer ${token}`)).toBe(true);

    const rotated = rotateBotsMcpToken(dataDir);
    expect(rotated).not.toBe(token);
    expect(mode(tokenPath)).toBe(0o600);
    expect(verify(`Bearer ${token}`)).toBe(false);
    expect(verify(`Bearer ${rotated}`)).toBe(true);
  });

  it("writes an owner-only discovery file with the current URL and removes only its own", () => {
    const started = startBotsMcp({ dataDir, bots: fakeBots, warn: () => {}, pid: 4242 });
    started.announce("0.0.0.0", 5123);
    const discovery = readBotsMcpDiscovery(dataDir);
    expect(discovery).toMatchObject({
      version: 1,
      url: "http://127.0.0.1:5123/mcp/bots",
      tokenPath: botsMcpPaths(dataDir).tokenPath,
      pid: 4242,
    });
    expect(mode(botsMcpPaths(dataDir).discoveryPath)).toBe(0o600);
    expect(started.connection().url).toBe("http://127.0.0.1:5123/mcp/bots");

    startBotsMcp({ dataDir, bots: fakeBots, warn: () => {}, pid: 1 }).withdraw();
    expect(readBotsMcpDiscovery(dataDir)?.pid).toBe(4242);
    started.withdraw();
    expect(readBotsMcpDiscovery(dataDir)).toBeNull();
  });

  it("dials IPv6 hosts in brackets", () => {
    expect(botsMcpUrl("::1", 80)).toBe("http://[::1]:80/mcp/bots");
    expect(botsMcpUrl("localhost", 80)).toBe("http://localhost:80/mcp/bots");
  });
});

describe("Scuttleheads MCP endpoint auth", () => {
  let dataDir = "";
  let handler: (req: Request) => Promise<Response>;
  let token = "";
  beforeEach(() => {
    dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bots-endpoint-"));
    handler = startBotsMcp({ dataDir, bots: fakeBots, warn: () => {} }).handler;
    token = readBotsMcpToken(botsMcpPaths(dataDir).tokenPath)!;
  });
  afterEach(() => NodeFS.rmSync(dataDir, { recursive: true, force: true }));

  it("rejects a request with no token", async () => {
    const res = await handler(listRequest({}));
    expect(res.status).toBe(401);
    expect(decodeRpcBody(await res.json()).error?.message).toContain("scuttle mcp config");
  });

  it("rejects a wrong token", async () => {
    const res = await handler(listRequest({ authorization: "Bearer wrong-token" }));
    expect(res.status).toBe(401);
  });

  it("rejects a browser page from another origin even with the token", async () => {
    const res = await handler(
      listRequest({ authorization: `Bearer ${token}`, origin: "https://evil.example" }),
    );
    expect(res.status).toBe(403);
  });

  it("lists the Scuttlehead tools for the right token", async () => {
    const res = await handler(listRequest({ authorization: `Bearer ${token}` }));
    expect(res.status).toBe(200);
    const { tools } = decodeToolList(decodeRpcBody(await res.json()).result);
    expect(tools.map((tool) => tool.name)).toEqual([
      "scuttle_heads_list",
      "scuttle_head_read",
      "scuttle_head_message",
    ]);
  });
});
