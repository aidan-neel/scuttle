import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { DelegateAgentTaskResult } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { entityKeyPrefix } from "../../src/persistence/entityKeys.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer, startScuttleServer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { formatPrLink, formatThreadLink } from "../../src/services/agent/agentLinks.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";

const decodeThreadList = Schema.decodeUnknownSync(
  Schema.Struct({
    threads: Schema.Array(Schema.Struct({ id: Schema.String, link: Schema.String })),
  }),
);

describe("agent link formatting", () => {
  it("formats thread links with escaped titles and a fallback label", () => {
    expect(formatThreadLink("Audit cache", "t-1")).toBe("[Audit cache](scuttle-thread://t-1)");
    expect(formatThreadLink("Fix [flaky] test", "t-2")).toBe(
      "[Fix \\[flaky\\] test](scuttle-thread://t-2)",
    );
    expect(formatThreadLink("  ", "t-3")).toBe("[Thread](scuttle-thread://t-3)");
  });

  it("formats PR links compactly by number and falls back when the URL has none", () => {
    expect(formatPrLink("https://github.com/acme/repo/pull/123")).toBe(
      "[#123](https://github.com/acme/repo/pull/123)",
    );
    expect(formatPrLink("https://gitlab.example/mr/9")).toBe("[PR](https://gitlab.example/mr/9)");
  });
});

describe("scuttle MCP delegation links", () => {
  const tempRoots: string[] = [];
  afterEach(() => {
    while (tempRoots.length > 0) NodeFS.rmSync(tempRoots.pop()!, { recursive: true, force: true });
  });

  const makeRepo = (): string => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mcp-links-"));
    tempRoots.push(root);
    const repo = NodePath.join(root, "repo");
    NodeFS.mkdirSync(repo, { recursive: true });
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
    return repo;
  };

  it("returns the keyed subagent link from delegate_task, task_status, and thread_list", async () => {
    const repo = makeRepo();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const deps = yield* buildScuttleMcpDeps;
          const proj = yield* projects.create({ path: repo, name: "links" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
          const ctx = {
            threadId: agent.primaryThreadId,
            projectId: proj.id,
            agentId: agent.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };

          const delegated = yield* Effect.promise(async () =>
            deps.delegateTask(ctx, { title: "Audit cache", brief: "Check prompt caching" }),
          );
          const key = `${entityKeyPrefix(agent.name)}-1`;
          const link = `[${key}](scuttle-thread://${delegated.childThreadId})`;
          expect(delegated.title).toBe("Audit cache");
          expect(delegated.key).toBe(key);
          expect(delegated.link).toBe(link);

          const status = yield* Effect.promise(async () =>
            deps.getTaskStatus(ctx, { delegationId: delegated.delegationId }),
          );
          expect(status.link).toBe(link);

          const listed = decodeThreadList(
            yield* Effect.promise(async () => deps.listThreads(ctx, {})),
          );
          expect(listed.threads.find((t) => t.id === delegated.childThreadId)?.link).toBe(link);
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });

  it("includes the same keyed link in the POST /api/agents/:id/delegations response", async () => {
    const repo = makeRepo();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
    const server = await startScuttleServer({ port: 0, dbPath: ":memory:" });
    try {
      const json = { "Content-Type": "application/json" };
      const projRes = await fetch(`${server.url}/api/projects`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ path: repo, name: "links" }),
      });
      const proj = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
        await projRes.json(),
      );
      const agentsRes = await fetch(`${server.url}/api/agents`);
      const agent = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({ id: Schema.String, name: Schema.String, projectId: Schema.String }),
        ),
      )(await agentsRes.json()).find((a) => a.projectId === proj.id)!;

      const res = await fetch(`${server.url}/api/agents/${agent.id}/delegations`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ role: "small", kind: "task", title: "Audit cache", brief: "Check" }),
      });
      expect(res.status).toBe(201);
      const body = Schema.decodeUnknownSync(DelegateAgentTaskResult)(await res.json());
      const key = `${entityKeyPrefix(agent.name)}-1`;
      expect(body.key).toBe(key);
      expect(body.title).toBe("Audit cache");
      expect(body.link).toBe(`[${key}](scuttle-thread://${body.childThreadId})`);
    } finally {
      spy.mockRestore();
      await server.stop();
    }
  });
});
