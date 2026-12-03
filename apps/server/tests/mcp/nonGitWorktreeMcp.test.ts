import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { describeSchemaError } from "../../src/httpHelpers.ts";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;

const decodeToolResponse = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
      structuredContent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      content: Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) })),
    }),
  }),
);

describe("worktree MCP tools on unusual projects", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-ngw-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "done" }));
  });

  afterAll(async () => {
    spy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const toolCaller = async (path: string, name: string, worktreeSetupScript?: string) => {
    const { deps, projectId, threadId } = await runtime.runPromise(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const agents = yield* AgentService.AgentService;
        const projects = yield* ProjectService.ProjectService;
        const project = yield* projects.create({ path, name });
        if (worktreeSetupScript !== undefined) {
          yield* projects.update(project.id, { worktreeSetupScript });
        }
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        return { deps, projectId: project.id, threadId: agent.primaryThreadId };
      }),
    );
    const registry = makeMcpSessionRegistry();
    const handler = createScuttleMcpHandler({ registry, deps });
    const { authorizationHeader } = registry.issueToken({ threadId, projectId });
    const call = async (tool: string, args: Record<string, unknown>) => {
      const response = await handler(
        new Request("http://scuttle.local/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: authorizationHeader },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: tool, arguments: args },
          }),
        }),
      );
      const { result } = decodeToolResponse(await response.json());
      return { ...result, text: result.content.map((c) => c.text ?? "").join("\n") };
    };
    return Object.assign(call, { threadId });
  };

  it("degrades worktree status, delegation and handoff in a non-git folder", async () => {
    const dir = NodePath.join(root, "plain");
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, "notes.txt"), "plain\n");
    const call = await toolCaller(dir, "plain");

    const status = await call("scuttle_worktree_status", {});
    expect(status.isError).toBe(false);
    expect(status.structuredContent).toMatchObject({ attached: false, dirty: false });

    const delegated = await call("scuttle_delegate_task", {
      title: "Plain worker",
      brief: "Report back",
      helperModels: "off",
    });
    expect(delegated.isError).toBe(false);
    expect(delegated.structuredContent).toMatchObject({ childThreadId: expect.any(String) });

    const handoff = await call("scuttle_worktree_handoff", {});
    expect(handoff.isError).toBe(true);
    expect(handoff.text).toContain("is not a Git repository");
  }, 20_000);

  it("falls back to the local branch when origin is unreachable", async () => {
    const repo = makeTempGitRepo(root, "offline");
    gitSync(repo, "remote", "add", "origin", "file:///nonexistent/scuttle-missing-origin.git");
    const call = await toolCaller(repo, "offline");
    const started = Date.now();
    const handoff = await call("scuttle_worktree_handoff", { startFromOrigin: true });
    expect(handoff.isError).toBe(false);
    expect(handoff.structuredContent).toMatchObject({ startedFromOrigin: false });
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 20_000);

  it("flags a failing setup script on handoff and delegation, and reads issue history back", async () => {
    const repo = makeTempGitRepo(root, "failing-setup");
    const call = await toolCaller(repo, "failing-setup", "echo out; echo err >&2; exit 3");
    NodeFS.writeFileSync(NodePath.join(repo, "scratch.txt"), "wip\n");
    const handoff = await call("scuttle_worktree_handoff", {});
    expect(handoff.isError).toBe(false);
    const handed = handoff.structuredContent ?? {};
    expect(handed).toMatchObject({
      carriedChanges: true,
      setup: { exitCode: 3, output: "out\nerr" },
      warnings: [{ code: "setup_failed", message: expect.stringContaining("exited with code 3") }],
    });
    // Simulate a mid-turn handoff: the thread's cwd catches up only at the next turn.
    await runtime.runPromise(
      Effect.flatMap(Sqlite.SqliteDatabase, ({ db }) =>
        Effect.sync(() =>
          db.prepare("UPDATE threads SET cwd = ? WHERE id = ?").run(repo, call.threadId),
        ),
      ),
    );
    const status = await call("scuttle_worktree_status", {});
    expect(status.structuredContent).toMatchObject({ cwd: repo, movesAtNextTurn: true });

    const issue = await call("scuttle_issue_create", { title: "Track it" });
    const issueKey = String(issue.structuredContent?.key);
    const delegated = await call("scuttle_delegate_task", {
      title: "Worker",
      brief: "Report back",
      helperModels: "off",
      issueId: issueKey,
    });
    const codes = (
      (delegated.structuredContent?.warnings ?? []) as ReadonlyArray<{ code: string }>
    ).map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["setup_failed", "uncommitted_changes"]));
    const workerKey = String(delegated.structuredContent?.key);
    const wrong = await call("scuttle_delegate_task", {
      title: "Wrong",
      brief: "x",
      issueId: workerKey,
    });
    expect(wrong.text).toContain(`linked to issue ${issueKey}`);

    await call("scuttle_issue_update", { issue: issueKey, comment: `See ${workerKey}` });
    const read = await call("scuttle_issue_list", { issue: issueKey });
    const activities = (read.structuredContent?.activities ?? []) as ReadonlyArray<{
      kind: string;
      body: string;
    }>;
    expect(activities.some((a) => a.kind === "comment" && a.body.includes(workerKey))).toBe(true);
  }, 30_000);

  it("explains schema failures with the field and the rule", () => {
    const error = describeSchemaError({
      message: 'Thread code must be 2–8 uppercase letters or digits.\n  at ["threadCode"]',
    });
    expect(error.message).toBe(
      "Invalid threadCode: Thread code must be 2–8 uppercase letters or digits.",
    );
    expect(describeSchemaError({ message: "" }).message).toBe(
      "Request body did not match expected schema.",
    );
  });
});
