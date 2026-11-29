import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { formatPrLink, formatThreadLink } from "../../src/services/agent/agentLinks.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";

const decodeThreadList = Schema.decodeUnknownSync(
  Schema.Struct({
    threads: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        key: Schema.optionalKey(Schema.String),
        link: Schema.String,
      }),
    ),
  }),
);

const decodeCompactRead = Schema.decodeUnknownSync(
  Schema.Struct({
    title: Schema.String,
    delegation: Schema.Struct({
      delegationId: Schema.String,
      key: Schema.String,
      status: Schema.String,
    }),
    turns: Schema.Array(
      Schema.Struct({ userMessage: Schema.String, activityCount: Schema.Number }),
    ),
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

  it("returns short-key subagent links from delegate_task, task_status, and thread_list", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mcp-links-"));
    tempRoots.push(root);
    const repo = NodePath.join(root, "repo");
    NodeFS.mkdirSync(repo, { recursive: true });
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: repo });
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

          const [delegated, sibling] = yield* Effect.promise(() =>
            Promise.all([
              deps.delegateTask(ctx, { title: "Audit cache", brief: "Check prompt caching" }),
              deps.delegateTask(ctx, { title: "Audit logs", brief: "Check log volume" }),
            ]),
          );
          expect([delegated.key, sibling.key].sort()).toEqual(["LINK-1", "LINK-2"]);
          const link = `[${delegated.key}](scuttle-thread://${delegated.childThreadId})`;
          expect(delegated.title).toBe("Audit cache");
          expect(delegated.link).toBe(link);

          const status = yield* Effect.promise(async () =>
            deps.getTaskStatus(ctx, { delegationId: delegated.delegationId }),
          );
          expect(status.key).toBe(delegated.key);
          expect(status.title).toBe("Audit cache");
          expect(status.link).toBe(link);

          const listed = decodeThreadList(
            yield* Effect.promise(async () => deps.listThreads(ctx, {})),
          );
          const listedChild = listed.threads.find((t) => t.id === delegated.childThreadId);
          expect(listedChild?.title).toBe("Audit cache");
          expect(listedChild?.key).toBe(delegated.key);
          expect(listedChild?.link).toBe(link);
          expect(delegated.model).toBeString();
          expect<unknown>([delegated.providerId, delegated.model]).toEqual([
            status.providerId,
            status.model,
          ]);

          yield* Effect.promise(async () =>
            deps.dispatchExtension(
              "scuttle_task_wait",
              { delegationIds: [delegated.delegationId], timeoutSeconds: 5 },
              ctx,
            ),
          );
          const rawRead = yield* Effect.promise(async () =>
            deps.readThread(ctx, { threadId: delegated.childThreadId, compact: true }),
          );
          expect(JSON.stringify(rawRead)).not.toContain('"activities"');
          const read = decodeCompactRead(rawRead);
          expect(read.title).toBe("Audit cache");
          expect(read.delegation).toEqual({
            delegationId: delegated.delegationId,
            key: delegated.key!,
            status: "completed",
          });
          expect(read.turns[0]?.activityCount).toBeGreaterThanOrEqual(0);
          expect(read.turns[0]?.userMessage.length).toBeLessThanOrEqual(280);
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
    }
  });
});

describe("scuttle MCP task status report", () => {
  it("returns a settled worker's full final report instead of the truncated stored summary", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mcp-report-"));
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
    const report = Array.from({ length: 120 }, (_, i) => `Line ${i} of the report.`).join("\n\n");
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: report,
    }));
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const deps = yield* buildScuttleMcpDeps;
          const proj = yield* projects.create({ path: root, name: "report" });
          const agent = (yield* agents.list()).find((a) => a.projectId === proj.id)!;
          const ctx = {
            threadId: agent.primaryThreadId,
            projectId: proj.id,
            agentId: agent.id,
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };
          const d = yield* Effect.promise(async () =>
            deps.delegateTask(ctx, { title: "Report", brief: "Write a long report" }),
          );
          const waited = yield* Effect.promise(async () =>
            deps.dispatchExtension(
              "scuttle_task_wait",
              { delegationIds: [d.delegationId], timeoutSeconds: 5 },
              ctx,
            ),
          );
          expect(waited.result).toMatchObject({ timedOut: false });
          const status = yield* Effect.promise(async () =>
            deps.getTaskStatus(ctx, { delegationId: d.delegationId }),
          );
          expect(status.status).toBe("completed");
          expect(status.summary).toBe(report);
          const summary = (yield* agents.list()).find((a) => a.id === agent.id)?.lastSummary;
          expect(summary).toContain("Line 0 of the report.");
          // A blank line keeps the report's first line from merging into the title in Markdown.
          expect(summary).toMatch(/^\[Report\]\n\n/);
          expect(status.currentActivity).toBeUndefined();
        }),
      );
    } finally {
      spy.mockRestore();
      await runtime.dispose();
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
