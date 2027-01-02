import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { buildAcpMcpServers } from "../../src/providers/acpMcp.ts";
import { buildClaudeMcpConfigArg } from "../../src/providers/claudeMcpAndSteer.ts";
import { buildCodexMcpConfig } from "../../src/providers/codexHelpers.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ExternalMcpService from "../../src/services/ExternalMcpService.ts";
import { listEnabledExternalMcpServers } from "../../src/services/ExternalMcpService.ts";
import {
  buildFtsQuery,
  extractSnippet,
  searchThreadsInDb,
} from "../../src/services/threadSearch.ts";

const makeTestDb = () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES (?, ?, ?, 1, 'main', ?, ?)`,
  ).run("proj-a", "Alpha", "/tmp/alpha", now, now);
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES (?, ?, ?, 1, 'main', ?, ?)`,
  ).run("proj-b", "Beta", "/tmp/beta", now, now);
  return db;
};

describe("Full-text thread search (FTS5)", () => {
  it("indexes user and assistant messages automatically via triggers and returns ranked snippets", () => {
    const db = makeTestDb();
    const t1 = "2026-11-27T10:00:00.000Z";
    const t2 = "2026-11-27T11:00:00.000Z";
    const modelJson = JSON.stringify({
      providerId: "claude",
      providerKind: "claude",
      model: "claude-sonnet-4-6",
    });

    db.query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'local', 'feat/billing', '/tmp/alpha', 'claude', 'claude', 'claude-sonnet-4-6', '{"kind":"idle"}', ?, ?)`,
    ).run("th-1", "proj-a", "Alpha", "Stripe webhook retry", t1, t1);
    db.query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'local', 'fix/cache', '/tmp/beta', 'codex', 'codex', 'gpt-5', '{"kind":"idle"}', ?, ?)`,
    ).run("th-2", "proj-b", "Beta", "Redis TTL investigation", t2, t2);

    db.query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json)
       VALUES (?, ?, 1, ?, ?, 'completed', ?, ?, ?)`,
    ).run(
      "turn-1",
      "th-1",
      "Fix idempotency key mismatch on invoice webhooks",
      "Updated the Stripe signature verifier and persisted webhook_events with unique constraints.",
      t1,
      t1,
      modelJson,
    );
    db.query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json)
       VALUES (?, ?, 1, ?, ?, 'completed', ?, ?, ?)`,
    ).run(
      "turn-2",
      "th-2",
      "Why does the LRU cache evict sessions early?",
      "Found a 30-second sliding TTL override in sessionStore.ts.",
      t2,
      t2,
      modelJson,
    );

    const hitAssistant = searchThreadsInDb(db, "webhook_events");
    expect(hitAssistant.matches).toHaveLength(1);
    expect(hitAssistant.matches[0]?.threadId).toBe(ThreadId.make("th-1"));
    expect(hitAssistant.matches[0]?.role).toBe("assistant");
    expect(hitAssistant.matches[0]?.snippet).toContain("webhook_events");

    const hitUser = searchThreadsInDb(db, "idempotency");
    expect(hitUser.matches[0]?.role).toBe("user");

    const scoped = searchThreadsInDb(db, "TTL", { projectId: "proj-a" });
    expect(scoped.matches).toHaveLength(0);

    const scopedBeta = searchThreadsInDb(db, "TTL", { projectId: "proj-b" });
    expect(scopedBeta.matches).toHaveLength(1);
    expect(scopedBeta.matches[0]?.threadId).toBe(ThreadId.make("th-2"));

    // Special characters must never break FTS5 syntax
    expect(buildFtsQuery('foo:bar/baz (test) "quoted"')).toContain('"foo"*');
    expect(() => searchThreadsInDb(db, "foo:bar/baz (test) * -")).not.toThrow();

    // Trigger updates FTS when assistant message changes
    db.query("UPDATE turns SET assistant_message = ? WHERE id = ?").run(
      "Replaced with exponential backoff token bucket.",
      "turn-1",
    );
    expect(searchThreadsInDb(db, "backoff").matches[0]?.threadId).toBe(ThreadId.make("th-1"));
    expect(searchThreadsInDb(db, "webhook_events").matches).toHaveLength(0);

    // Snippet trims long text around match
    const longText = `${"a".repeat(200)} needle_target ${"b".repeat(200)}`;
    const snippet = extractSnippet(longText, "needle_target", 60);
    expect(snippet).toContain("needle_target");
    expect(snippet.length).toBeLessThanOrEqual(64);
    expect(
      extractSnippet(`${"the build output ".repeat(20)} the build passed`, "the build passed"),
    ).toContain("the build passed");

    db.query(
      "UPDATE turns SET origin = ?, user_message = ?, assistant_message = ? WHERE id = ?",
    ).run(
      "agent",
      "Then check the **worker**",
      "Then **the** `build` passed. [Worker](scuttle-thread://th-2) scuttle-thread://th-3",
      "turn-1",
    );
    expect(searchThreadsInDb(db, "the").matches[0]).toMatchObject({
      role: "assistant",
      snippet: "Then the build passed. Worker",
    });

    db.query("UPDATE turns SET assistant_message = ? WHERE id = ?").run("Then done.", "turn-1");
    expect(searchThreadsInDb(db, "the").matches[0]).toMatchObject({
      role: "user",
      origin: "agent",
      snippet: "Then check the worker",
    });

    db.query("UPDATE turns SET origin = ? WHERE id = ?").run("system", "turn-1");
    expect(searchThreadsInDb(db, "worker").matches[0]).toMatchObject({ origin: "system" });
  });
});

describe("ExternalMcpService and cross-provider injection", () => {
  it("supports CRUD, validation, project overrides, live HTTP testConnection, and provider formatting", async () => {
    const db = makeTestDb();
    const sqlLayer = Layer.succeed(Sqlite.SqliteDatabase, { db, ping: () => Effect.succeed(true) });
    const busLayer = EventBus.layer;
    const mcpLayer = ExternalMcpService.layer.pipe(
      Layer.provide(sqlLayer),
      Layer.provide(busLayer),
    );
    const runtime = ManagedRuntime.make(Layer.mergeAll(sqlLayer, busLayer, mcpLayer));

    const fakeMcp = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as { id?: number; method?: string };
        if (body.method === "initialize") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2025-03-26",
              serverInfo: { name: "Linear Mock MCP", version: "1.0.0" },
              capabilities: { tools: {} },
            },
          });
        }
        if (body.method === "tools/list") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [{ name: "list_issues" }, { name: "create_issue" }],
            },
          });
        }
        return new Response(null, { status: 202 });
      },
    });

    try {
      const svc = runtime.runSync(ExternalMcpService.ExternalMcpService);

      // Reserved name rejected
      await expect(
        runtime.runPromise(
          svc.create({ name: "scuttle", transport: "stdio", command: "npx", args: [] }),
        ),
      ).rejects.toThrow(/reserved/i);

      // Global HTTP server
      const linear = await runtime.runPromise(
        svc.create({
          name: "linear",
          transport: "http",
          url: `http://127.0.0.1:${fakeMcp.port}/mcp`,
          headers: { Authorization: "Bearer lin_123" },
        }),
      );
      expect(linear.scope).toBe("global");

      // Live HTTP testConnection
      const testRes = await runtime.runPromise(svc.testConnection(linear.id));
      expect(testRes.ok).toBe(true);
      expect(testRes.serverName).toBe("Linear Mock MCP");
      expect(testRes.toolCount).toBe(2);
      expect(testRes.tools).toEqual(["list_issues", "create_issue"]);

      // Project-scoped stdio server + project override of same name
      const github = await runtime.runPromise(
        svc.create({
          name: "github",
          transport: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
          env: { GITHUB_TOKEN: "ghp_test" },
          projectId: ProjectId.make("proj-a"),
        }),
      );
      expect(github.scope).toBe("project");

      const effectiveAlpha = listEnabledExternalMcpServers(db, "proj-a");
      expect(effectiveAlpha.map((s) => s.name)).toEqual(["linear", "github"]);
      const effectiveBeta = listEnabledExternalMcpServers(db, "proj-b");
      expect(effectiveBeta.map((s) => s.name)).toEqual(["linear"]);

      // Cross-provider formatting
      const builtIn = {
        url: "http://127.0.0.1:4100/mcp",
        authorizationHeader: "Bearer tok",
        threadId: "th-1",
        offersQuestionTool: true,
      };

      const claudeCfg = JSON.parse(buildClaudeMcpConfigArg(builtIn, effectiveAlpha)!);
      const providerOrder = ["scuttle", "github", "linear"];
      expect(Object.keys(claudeCfg.mcpServers)).toEqual(providerOrder);
      expect(claudeCfg.mcpServers.linear.url).toBe(`http://127.0.0.1:${fakeMcp.port}/mcp`);
      expect(claudeCfg.mcpServers.github.command).toBe("npx");

      const codexCfg = buildCodexMcpConfig(builtIn, effectiveAlpha) as {
        config: Record<string, unknown>;
      };
      expect(Object.keys(codexCfg.config)).toEqual(
        providerOrder.map((name) => "mcp_servers." + name),
      );

      const acpHttp = buildAcpMcpServers(
        { mcpCapabilities: { http: true } },
        builtIn,
        effectiveAlpha,
      );
      expect(acpHttp.map((s) => s.name)).toEqual(providerOrder);
      expect(acpHttp.find((s) => s.name === "linear")?.type).toBe("http");

      const acpStdio = buildAcpMcpServers({}, builtIn, effectiveAlpha);
      expect(acpStdio.map((s) => s.name)).toEqual(providerOrder);
      expect(acpStdio.find((s) => s.name === "linear")?.command).toBe(process.execPath);

      // Disable & delete
      await runtime.runPromise(svc.update(linear.id, { enabled: false }));
      expect(listEnabledExternalMcpServers(db, "proj-b")).toHaveLength(0);
      await runtime.runPromise(svc.remove(linear.id));
      const remaining = await runtime.runPromise(svc.list());
      expect(remaining.map((s) => s.name)).toEqual(["github"]);
    } finally {
      fakeMcp.stop(true);
      await runtime.dispose();
    }
  });
});
