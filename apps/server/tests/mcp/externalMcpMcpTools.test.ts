import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { dispatchExternalMcpMcpTool } from "../../src/mcp/externalMcpMcpTools.ts";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ExternalMcpService from "../../src/services/ExternalMcpService.ts";

const TOKEN = "ghp_super_secret_value_123";
const session: McpSessionContext = {
  threadId: "thread-1",
  projectId: "proj-a",
  createdAt: 0,
  lastSeenAt: 0,
};

const runtimes: Array<{ dispose: () => Promise<void> }> = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.dispose();
});

const setup = () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES ('proj-a', 'Alpha', '/tmp/alpha', 1, 'main', ?, ?)`,
  ).run(now, now);
  const sqlLayer = Layer.succeed(Sqlite.SqliteDatabase, { db, ping: () => Effect.succeed(true) });
  const busLayer = EventBus.layer;
  const mcpLayer = ExternalMcpService.layer.pipe(Layer.provide(sqlLayer), Layer.provide(busLayer));
  const runtime = ManagedRuntime.make(mcpLayer);
  runtimes.push(runtime);
  const consumed: string[] = [];
  const refs = new Map([["secret-ref:" + "a".repeat(32), TOKEN]]);

  const call = async (name: string, args: Record<string, unknown>) =>
    dispatchExternalMcpMcpTool(name, args, session, {
      servers: await runtime.runPromise(Effect.service(ExternalMcpService.ExternalMcpService)),
      consumeSecret: async (ref, projectId) => {
        const value = refs.get(ref);
        if (value === undefined || projectId !== "proj-a") throw new Error("ref-unavailable");
        refs.delete(ref);
        consumed.push(ref);
        return value;
      },
    });

  const storedEnv = (name: string) =>
    JSON.parse(
      db
        .query<{ env_json: string }, [string]>(
          "SELECT env_json FROM external_mcp_servers WHERE name = ?",
        )
        .get(name)!.env_json,
    ) as Record<string, string>;

  return { call, consumed, storedEnv };
};

describe("scuttle_mcp_server_update and scuttle_mcp_servers_read", () => {
  it("adds a project server from a secretRef and never echoes the stored value", async () => {
    const { call, consumed, storedEnv } = setup();
    const added = await call("scuttle_mcp_server_update", {
      action: "add",
      name: "github",
      transport: "stdio",
      command: "github-mcp",
      env: { GITHUB_TOKEN: { secretRef: `secret-ref:${"a".repeat(32)}` }, LOG: "info" },
    });

    expect(JSON.stringify(added)).not.toContain(TOKEN);
    expect(added).toMatchObject({
      server: {
        name: "github",
        projectId: "proj-a",
        env: { GITHUB_TOKEN: { stored: true }, LOG: { stored: true } },
      },
    });
    expect(consumed).toHaveLength(1);
    expect(storedEnv("github")).toEqual({ GITHUB_TOKEN: TOKEN, LOG: "info" });

    const read = await call("scuttle_mcp_servers_read", {});
    expect(JSON.stringify(read)).not.toContain(TOKEN);
    expect(read).toMatchObject({
      servers: [{ name: "github", env: { GITHUB_TOKEN: { stored: true } } }],
    });
  });

  it("patches env: keeps stored values, sets, removes, and renames", async () => {
    const { call, storedEnv } = setup();
    await call("scuttle_mcp_server_update", {
      action: "add",
      name: "github",
      transport: "stdio",
      command: "github-mcp",
      env: { GITHUB_TOKEN: { secretRef: `secret-ref:${"a".repeat(32)}` }, LOG: "info", OLD: "x" },
      scope: "global",
    });

    const updated = await call("scuttle_mcp_server_update", {
      action: "update",
      name: "github",
      rename: "gh",
      env: { GITHUB_TOKEN: { stored: true }, LOG: "debug", OLD: null },
      enabled: false,
    });

    expect(updated).toMatchObject({ server: { name: "gh", enabled: false } });
    expect(JSON.stringify(updated)).not.toContain(TOKEN);
    expect(storedEnv("gh")).toEqual({ GITHUB_TOKEN: TOKEN, LOG: "debug" });
  });

  it("rejects keeping a value that was never stored and a reused secretRef", async () => {
    const { call } = setup();
    const ref = `secret-ref:${"a".repeat(32)}`;
    await call("scuttle_mcp_server_update", {
      action: "add",
      name: "linear",
      transport: "http",
      url: "https://mcp.linear.app/mcp",
      headers: { Authorization: { secretRef: ref } },
    });

    await expect(
      call("scuttle_mcp_server_update", {
        action: "update",
        name: "linear",
        headers: { "X-Missing": { stored: true } },
      }),
    ).rejects.toThrow(/no stored value/);
    await expect(
      call("scuttle_mcp_server_update", {
        action: "update",
        name: "linear",
        headers: { Authorization: { secretRef: ref } },
      }),
    ).rejects.toThrow(/ref-unavailable/);
  });

  it("removes a server by name and explains an unknown target", async () => {
    const { call } = setup();
    await call("scuttle_mcp_server_update", {
      action: "add",
      name: "docs",
      transport: "http",
      url: "https://example.com/mcp",
    });

    expect(
      await call("scuttle_mcp_server_update", { action: "remove", name: "docs" }),
    ).toMatchObject({ removed: true, name: "docs" });
    expect(await call("scuttle_mcp_servers_read", {})).toEqual({ servers: [] });
    await expect(
      call("scuttle_mcp_server_update", { action: "remove", name: "docs" }),
    ).rejects.toThrow(/No MCP server matches name "docs"/);
  });
});
