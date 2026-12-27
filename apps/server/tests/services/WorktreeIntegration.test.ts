import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type ServerPushEvent,
  ThreadWorktreeStatus,
  WorktreeHandoffResult,
  WorktreeInfo,
  WorktreeSettings,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { defaultServerConfig } from "../../src/config.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { buildClaudeTurnEnv } from "../../src/providers/claudeEnv.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const count = (db: Database, sql: string) =>
  db.query<{ readonly n: number }, []>(sql).get()?.n ?? 0;

describe("worktree integration", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
  const api = async (method: string, path: string, body?: unknown) => {
    const request = new Request(`http://localhost${path}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const response = await run(handleApiRequest(request, new URL(request.url)));
    const text = (await response?.text()) ?? "";
    return { status: response?.status ?? 0, body: text.length > 0 ? JSON.parse(text) : null };
  };
  let claudeSpy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wti-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    claudeSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
  });

  afterEach(() => claudeSpy.mockClear());

  afterAll(async () => {
    claudeSpy.mockRestore();
    await runtime.dispose();
    removeDir(root);
  });

  it("serves worktree settings, project worktrees, thread status, and handoff over HTTP", async () => {
    const repo = makeTempGitRepo(root, "http");
    const project = (await api("POST", "/api/projects", { path: repo })).body;
    const settings = await api("GET", "/api/worktree-settings");
    expect(Schema.decodeUnknownSync(WorktreeSettings)(settings.body).startFromOrigin).toBe(true);
    const patched = await api("PATCH", "/api/worktree-settings", {
      branchPrefix: "wt/",
      startFromOrigin: false,
    });
    expect(patched.body).toEqual({
      worktreeRoot: NodePath.join(root, "worktrees"),
      branchPrefix: "wt/",
      startFromOrigin: false,
    });
    expect((await api("PATCH", "/api/worktree-settings", { worktreeRoot: "rel" })).status).toBe(
      400,
    );

    const thread = await run(
      Effect.flatMap(ThreadService.ThreadService, (threads) =>
        threads.createIdle({
          projectId: project.id,
          title: "Over HTTP",
          runtime: "local",
          branch: "main",
          modelSelection: {
            providerId: ProviderId.make("claude"),
            providerKind: "claude",
            model: "claude-sonnet-4-5",
          },
        }),
      ),
    );
    const status = await api("GET", `/api/threads/${thread.id}/worktree`);
    expect(Schema.decodeUnknownSync(ThreadWorktreeStatus)(status.body)).toEqual({
      attached: false,
      path: null,
      exists: true,
      branch: "main",
      projectRoot: repo,
      startFromOriginDefault: false,
      dirty: false,
      ownedByThread: false,
      changedFileCount: 0,
      changedFiles: [],
      cwd: repo,
      movesAtNextTurn: false,
      restorable: false,
    });
    const handoff = await api("POST", `/api/threads/${thread.id}/worktree/handoff`);
    const handed = Schema.decodeUnknownSync(WorktreeHandoffResult)(handoff.body);
    expect(handed.branch.startsWith("wt/over-http-")).toBe(true);
    expect(handed.thread.runtime).toBe("worktree");

    const listed = await api("GET", `/api/projects/${project.id}/worktrees`);
    const worktrees = Schema.decodeUnknownSync(Schema.Array(WorktreeInfo))(listed.body);
    expect(worktrees.map((wt) => wt.path)).toEqual([repo, handed.worktreePath]);
    const blocked = await api("DELETE", `/api/projects/${project.id}/worktrees`, {
      path: handed.worktreePath,
    });
    expect(blocked.status).toBe(409);
    expect(
      (await api("DELETE", `/api/projects/${project.id}/worktrees`, { path: repo })).status,
    ).toBe(400);
    await api("PATCH", "/api/worktree-settings", {
      branchPrefix: "scuttle/",
      startFromOrigin: true,
    });
  });

  it("validates project updates and uses the project thread code for work keys", async () => {
    const repo = makeTempGitRepo(root, "codes");
    const project = (await api("POST", "/api/projects", { path: repo })).body;
    expect((await api("PATCH", `/api/projects/${project.id}`, { threadCode: "abc" })).status).toBe(
      400,
    );
    const updated = await api("PATCH", `/api/projects/${project.id}`, {
      name: "Renamed",
      threadCode: "ACME",
      worktreeSetupScript: "  bun install  ",
    });
    expect(updated.body).toMatchObject({
      name: "Renamed",
      threadCode: "ACME",
      worktreeSetupScript: "bun install",
    });
    const cleared = await api("PATCH", `/api/projects/${project.id}`, {
      worktreeSetupScript: null,
    });
    expect(cleared.body.worktreeSetupScript).toBeUndefined();
    expect(cleared.body.threadCode).toBe("ACME");

    const { issue, delegation } = await run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const issue = yield* agents.createIssue(agent.id, { title: "Keyed" });
        const delegation = yield* agents.delegateTask(agent.id, {
          role: "medium",
          kind: "task",
          title: "Keyed worker",
          brief: "Work",
          runtime: "local",
        });
        return { issue, delegation };
      }),
    );
    expect(issue.key).toBe("ACME-1");
    expect(delegation.key).toBe("ACME-3");
  });

  it("exposes worktree status, list, and handoff as Scuttle MCP tools", async () => {
    expect(SCUTTLE_MCP_TOOL_NAMES).toEqual(
      expect.arrayContaining([
        "scuttle_worktree_status",
        "scuttle_worktree_list",
        "scuttle_worktree_handoff",
      ]),
    );
    const repo = makeTempGitRepo(root, "mcp");
    NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "dirty for handoff\n");
    const results = await run(
      Effect.gen(function* () {
        const deps = yield* buildScuttleMcpDeps;
        const agents = yield* AgentService.AgentService;
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: repo }),
        );
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const ctx = {
          threadId: agent.primaryThreadId,
          projectId: project.id,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        };
        const call = (name: string, args: Record<string, unknown> = {}) =>
          Effect.promise(() => deps.dispatchExtension(name, args, ctx));
        return {
          agentId: agent.id,
          primaryThreadId: agent.primaryThreadId,
          status: yield* call("scuttle_worktree_status"),
          handoff: yield* call("scuttle_worktree_handoff", { branch: "agent/handoff" }),
          list: yield* call("scuttle_worktree_list"),
          manual: yield* Effect.sync(() =>
            gitSync(repo, "worktree", "add", "-q", "-b", "feature/manual", `${repo}-manual`),
          ),
          scoped: yield* call("scuttle_worktree_list"),
          all: yield* call("scuttle_worktree_list", { scope: "all" }),
        };
      }),
    );
    const unwrap = (r: { readonly handled: boolean; readonly result?: unknown }) => {
      expect(r.handled).toBe(true);
      return r.result;
    };
    const status = Schema.decodeUnknownSync(ThreadWorktreeStatus)(unwrap(results.status));
    expect(status).toMatchObject({ attached: false, dirty: true, projectRoot: repo });
    expect(unwrap(results.status)).toMatchObject({
      threadId: results.primaryThreadId,
      agentId: results.agentId,
      threadRole: "agent-primary",
      delegatedWorktrees: [],
    });
    const handoff = Schema.decodeUnknownSync(WorktreeHandoffResult)(unwrap(results.handoff));
    expect(handoff.branch).toBe("agent/handoff");
    expect(NodeFS.readFileSync(NodePath.join(handoff.worktreePath, "README.md"), "utf8")).toBe(
      "dirty for handoff\n",
    );
    const list = Schema.decodeUnknownSync(Schema.Struct({ worktrees: Schema.Array(WorktreeInfo) }))(
      unwrap(results.list),
    );
    expect(list.worktrees.map((wt) => wt.branch)).toEqual(["main", "agent/handoff"]);
    const Annotated = Schema.Struct({
      worktrees: Schema.Array(
        Schema.Struct({
          branch: Schema.NullOr(Schema.String),
          managed: Schema.Boolean,
          threads: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
        }),
      ),
      hiddenCount: Schema.Number,
      hiddenSample: Schema.optionalKey(
        Schema.Array(Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) })),
      ),
    });
    const scoped = Schema.decodeUnknownSync(Annotated)(unwrap(results.scoped));
    expect(scoped.worktrees.map((wt) => wt.branch)).toEqual(["main", "agent/handoff"]);
    expect(scoped.hiddenCount).toBe(1);
    expect(scoped.hiddenSample).toEqual([{ path: `${repo}-manual`, branch: "feature/manual" }]);
    expect(JSON.stringify(unwrap(results.scoped))).toContain("scope: 'all'");
    expect(scoped.worktrees[1]?.threads.length).toBe(1);
    const all = Schema.decodeUnknownSync(Annotated)(unwrap(results.all));
    expect(all.worktrees.map((wt) => [wt.branch, wt.managed]).sort()).toEqual([
      ["agent/handoff", true],
      ["feature/manual", false],
      ["main", false],
    ]);
  });

  it("deletes a project with its agents, workers, owned worktrees, and tier overrides", async () => {
    const repo = makeTempGitRepo(root, "doomed");
    const manual = NodePath.join(root, "doomed-manual");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/mine", manual);
    const events: ServerPushEvent[] = [];
    const setup = await run(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const unsub = (yield* EventBus.EventBus).subscribe((e) => events.push(e));
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const project = yield* Effect.flatMap(ProjectService.ProjectService, (p) =>
          p.create({ path: repo }),
        );
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const worker = yield* agents.delegateTask(agent.id, {
          role: "medium",
          kind: "task",
          title: "Worker",
          brief: "Work",
          runtime: "worktree",
        });
        const base = {
          projectId: project.id,
          branch: "main",
          modelSelection: agent.modelSelection,
        };
        const owned = yield* threads.createIdle({
          ...base,
          title: "Owned",
          runtime: "worktree",
          setupWorktree: true,
        });
        const attached = yield* threads.createIdle({ ...base, title: "Mine", runtime: "local" });
        yield* threads.update(attached.id, { runtime: "worktree", worktreePath: manual });
        const now = new Date().toISOString();
        const tier = db.prepare(
          "INSERT INTO model_tier_configs (scope_key, scope_kind, target_id, config_json, updated_at) VALUES (?, ?, ?, '{}', ?)",
        );
        tier.run(`agent:${agent.id}`, "agent", agent.id, now);
        tier.run(`project:${project.id}`, "project", project.id, now);
        const workerPath = (yield* threads.getDetail(worker.childThreadId)).thread.worktreePath!;
        return { db, unsub, project, agent, ownedPath: owned.worktreePath!, workerPath };
      }),
    );
    expect(NodeFS.existsSync(setup.workerPath)).toBe(true);

    expect((await api("DELETE", `/api/projects/${setup.project.id}`)).status).toBe(204);
    setup.unsub();

    const { db, project, agent } = setup;
    expect(count(db, `SELECT COUNT(*) AS n FROM agents WHERE project_id = '${project.id}'`)).toBe(
      0,
    );
    expect(count(db, `SELECT COUNT(*) AS n FROM threads WHERE project_id = '${project.id}'`)).toBe(
      0,
    );
    expect(
      count(
        db,
        `SELECT COUNT(*) AS n FROM model_tier_configs WHERE target_id IN ('${agent.id}', '${project.id}')`,
      ),
    ).toBe(0);
    expect(NodeFS.existsSync(setup.workerPath)).toBe(false);
    expect(NodeFS.existsSync(setup.ownedPath)).toBe(false);
    expect(NodeFS.existsSync(manual)).toBe(true);
    expect(events.some((e) => e.kind === "agent.deleted" && e.agentId === agent.id)).toBe(true);
    expect(events.some((e) => e.kind === "project.deleted" && e.projectId === project.id)).toBe(
      true,
    );
    const agentsAfter = await run(
      Effect.flatMap(AgentService.AgentService, (agents) => agents.list()),
    );
    expect(agentsAfter.some((a) => a.projectId === project.id)).toBe(false);
  });
});

describe("Claude auto-memory isolation", () => {
  it("disables Claude auto-memory for Scuttle agents and their workers only", () => {
    const agentEnv = buildClaudeTurnEnv({ PATH: "/bin" }, { SCUTTLE_AGENT_ID: "agent-1" });
    expect(agentEnv.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    expect(agentEnv.PATH).toBe("/bin");
    expect(buildClaudeTurnEnv({ PATH: "/bin" }, { SCUTTLE_API_URL: "x" })).not.toHaveProperty(
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
    );
    const explicit = buildClaudeTurnEnv(
      { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" },
      { SCUTTLE_AGENT_ID: "agent-1" },
    );
    expect(explicit.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("0");
  });
});

describe("worktree root defaults", () => {
  it("keeps worktrees inside a custom or in-memory data dir and uses ~/.scuttle/worktrees otherwise", () => {
    const saved = { data: process.env.SCUTTLE_DATA_DIR, db: process.env.SCUTTLE_DB_PATH };
    delete process.env.SCUTTLE_DATA_DIR;
    delete process.env.SCUTTLE_DB_PATH;
    try {
      expect(defaultServerConfig({ dataDir: "/srv/scuttle" }).worktreeRoot).toBe(
        NodePath.join("/srv/scuttle/worktrees"),
      );
      expect(defaultServerConfig({ dbPath: "/var/scuttle/state.sqlite" }).worktreeRoot).toBe(
        NodePath.join(NodeOS.homedir(), ".scuttle", "worktrees"),
      );
      const memory = defaultServerConfig({ dbPath: ":memory:" });
      expect(memory.worktreeRoot).toBe(NodePath.join(memory.dataDir, "worktrees"));
      expect(defaultServerConfig().worktreeRoot).toBe(
        NodePath.join(NodeOS.homedir(), ".scuttle", "worktrees"),
      );
    } finally {
      if (saved.data !== undefined) process.env.SCUTTLE_DATA_DIR = saved.data;
      if (saved.db !== undefined) process.env.SCUTTLE_DB_PATH = saved.db;
    }
  });
});
