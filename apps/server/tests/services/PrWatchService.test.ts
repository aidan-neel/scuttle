import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type {
  ModelSelection,
  PrWatch,
  PrWatchUntil,
  QueuedTurn,
  ServerPushEvent,
  Thread,
  ThreadDetail,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "../../src/config.ts";
import { dispatchPrWatchMcpTool } from "../../src/mcp/prWatchMcpTools.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { handlePrWatchApiRequest } from "../../src/prWatchRoutes.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import type { CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { parsePrUrl } from "../../src/services/prWatch/prPolling.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { ThreadServiceError } from "../../src/services/threadServiceTypes.ts";

const PROJECT_ID = ProjectId.make("proj-pr-watch");
const THREAD_ID = ThreadId.make("thread-pr-watch");
const PR_URL = "https://github.com/acme/widgets/pull/42";

const seedDb = (db: Database): Thread => {
  const now = new Date().toISOString();
  const model: ModelSelection = {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  };
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'scuttle', '/tmp/scuttle', 1, 'main', ?, ?)",
  ).run(PROJECT_ID, now, now);
  db.prepare(
    "INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, ?, 'scuttle', 'PR Babysit', 'local', 'feat/pr', '/tmp/scuttle', 'claude', 'claude', 'claude-sonnet-4-6', '{\"kind\":\"idle\"}', ?, ?)",
  ).run(THREAD_ID, PROJECT_ID, now, now);
  return {
    id: THREAD_ID,
    projectId: PROJECT_ID,
    projectName: "scuttle",
    title: "PR Babysit",
    runtime: "local",
    branch: "feat/pr",
    cwd: "/tmp/scuttle",
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    status: { kind: "idle" },
    createdAt: now,
    updatedAt: now,
  };
};

interface Wake {
  readonly threadId: ThreadId;
  readonly prompt: string;
  readonly mode: string | undefined;
}

const mockThreadLayer = (db: Database, thread: Thread, dispatched: Wake[]) => {
  const unused = () => Effect.fail(new ThreadServiceError({ detail: "unused" }));
  const detail: ThreadDetail = {
    thread,
    turns: [],
    checkpoints: [],
    queuedTurns: [],
    visualizations: [],
  };
  return Layer.succeed(ThreadService.ThreadService, {
    list: () => Effect.succeed([thread]),
    getDetail: (id) =>
      id === thread.id
        ? Effect.succeed(detail)
        : Effect.fail(new ThreadServiceError({ detail: "missing" })),
    dispatchTurn: (threadId, input) =>
      Effect.sync(() => {
        if (
          !db.query<{ id: string }, [string]>("SELECT id FROM threads WHERE id = ?").get(threadId)
        )
          throw new ThreadServiceError({ detail: "missing" });
        dispatched.push({ threadId, prompt: input.prompt, mode: input.mode });
        const now = new Date().toISOString();
        const queuedTurn: QueuedTurn = {
          id: crypto.randomUUID(),
          threadId,
          prompt: input.prompt,
          position: dispatched.length,
          status: "queued",
          createdAt: now,
          updatedAt: now,
        };
        return { kind: "queued" as const, queuedTurn };
      }),
    create: unused,
    createIdle: unused,
    sendTurn: unused,
    interrupt: unused,
    settle: unused,
    compact: unused,
    rewindThread: unused,
    listQueuedTurns: unused,
    editQueuedTurn: unused,
    cancelQueuedTurn: unused,
    promoteQueuedTurn: unused,
    listVisualizations: unused,
    update: unused,
    remove: unused,
    respondApproval: unused,
    askUser: unused,
  });
};

type CliReply = { readonly exitCode: number; readonly stdout: string; readonly stderr?: string };

const withHarness = async (
  handler: (argv: ReadonlyArray<string>) => CliReply,
  fn: (h: {
    readonly dispatched: Wake[];
    readonly events: ServerPushEvent[];
    readonly cliCalls: Array<ReadonlyArray<string>>;
    readonly run: <A, E>(e: Effect.Effect<A, E, PrWatchService.PrWatchService>) => Promise<A>;
    readonly svc: PrWatchService.PrWatchService["Service"];
    readonly watchAndPoll: (url: string, until?: PrWatchUntil) => Promise<PrWatch>;
    readonly poll: (id: PrWatchId) => Promise<PrWatch>;
    readonly makeFreshRuntime: () => ManagedRuntime.ManagedRuntime<
      PrWatchService.PrWatchService,
      never
    >;
  }) => Promise<void>,
) => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  const thread = seedDb(db);
  const dispatched: Wake[] = [];
  const events: ServerPushEvent[] = [];
  const cliCalls: Array<ReadonlyArray<string>> = [];
  const runner: CommandRunner = (argv) =>
    Effect.sync(() => {
      cliCalls.push(argv);
      const r = handler(argv);
      return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? "", timedOut: false };
    });

  const buildLayer = () => {
    const sql = Layer.succeed(Sqlite.SqliteDatabase, { db, ping: () => Effect.succeed(true) });
    const bus = EventBus.layer;
    const git = GitService.layer;
    const proj = ProjectService.layer.pipe(
      Layer.provide(ServerConfig.layer({ dbPath: ":memory:" })),
      Layer.provide(sql),
      Layer.provide(git),
      Layer.provide(bus),
    );
    const pr = PrWatchService.layer({ runner, enablePolling: false }).pipe(
      Layer.provide(sql),
      Layer.provide(bus),
      Layer.provide(mockThreadLayer(db, thread, dispatched)),
      Layer.provide(proj),
      Layer.provide(git),
    );
    return Layer.mergeAll(sql, bus, pr);
  };

  const runtime = ManagedRuntime.make(buildLayer());
  runtime.runSync(
    Effect.map(EventBus.EventBus, (bus) =>
      bus.subscribe((e) => {
        if (e.kind === "prWatch.updated" || e.kind === "prWatch.deleted") events.push(e);
      }),
    ),
  );
  const svc = runtime.runSync(PrWatchService.PrWatchService);
  const run = <A, E>(e: Effect.Effect<A, E, PrWatchService.PrWatchService>) =>
    runtime.runPromise(e);
  const poll = (id: PrWatchId) => run(svc.pollOne(id));
  const watchAndPoll = (url: string, until?: PrWatchUntil) =>
    run(
      Effect.flatMap(svc.watch({ threadId: THREAD_ID, url, ...(until ? { until } : {}) }), (w) =>
        svc.pollOne(w.id),
      ),
    );
  try {
    await fn({
      dispatched,
      events,
      cliCalls,
      run,
      svc,
      poll,
      watchAndPoll,
      makeFreshRuntime: () => ManagedRuntime.make(buildLayer()),
    });
  } finally {
    await runtime.dispose();
  }
};

const ghCheck = (name: string, status: string, conclusion: string | null, runId?: string) => ({
  name,
  status,
  conclusion,
  ...(runId ? { detailsUrl: `https://github.com/acme/widgets/actions/runs/${runId}/job/1` } : {}),
});
const makeGhPr = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    number: 42,
    title: "feat: add PR watch",
    url: PR_URL,
    state: "OPEN",
    isDraft: false,
    headRefOid: "abc1234567890",
    headRefName: "feat/pr",
    baseRefName: "main",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    statusCheckRollup: [ghCheck("typecheck", "COMPLETED", "SUCCESS", "9001")],
    comments: [],
    reviews: [],
    updatedAt: "2026-11-27T12:00:00Z",
    ...overrides,
  });

describe("parsePrUrl", () => {
  it("parses GitHub/GitLab URLs and rejects invalid ones", () => {
    expect(parsePrUrl(PR_URL)).toMatchObject({
      forge: "github",
      repo: "acme/widgets",
      number: 42,
      url: PR_URL,
    });
    expect(parsePrUrl(`${PR_URL}/checks?foo=1`)).toMatchObject({
      forge: "github",
      repo: "acme/widgets",
      number: 42,
    });
    expect(
      parsePrUrl("https://gitlab.com/group/sub/widgets/-/merge_requests/17/diffs"),
    ).toMatchObject({ forge: "gitlab", repo: "group/sub/widgets", number: 17 });
    for (const bad of [
      "",
      "https://github.com/acme/widgets/issues/42",
      "ftp://github.com/acme/widgets/pull/42",
      "https://gitlab.com/onlyone/-/merge_requests/1",
    ])
      expect(parsePrUrl(bad)).toBeNull();
  });
});

describe("PrWatchService", () => {
  it("creates, persists, and lists watches in SQLite across restarts", async () => {
    await withHarness(
      () => ({ exitCode: 0, stdout: makeGhPr() }),
      async (h) => {
        const created = await h.run(
          h.svc.watch({ threadId: THREAD_ID, url: PR_URL, until: "merged" }),
        );
        expect(created).toMatchObject({
          repo: "acme/widgets",
          number: 42,
          until: "merged",
          status: "watching",
        });
        expect(h.events.some((e) => e.kind === "prWatch.updated")).toBe(true);
        const fresh = h.makeFreshRuntime();
        try {
          expect(
            await fresh.runPromise(
              fresh.runSync(PrWatchService.PrWatchService).listWatches(THREAD_ID),
            ),
          ).toMatchObject([{ id: created.id, until: "merged" }]);
        } finally {
          await fresh.dispose();
        }
      },
    );
  });

  it("wakes on newly failing check and never double-wakes on identical poll or restart", async () => {
    const pr = makeGhPr({ statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE", "555")] });
    await withHarness(
      (argv) => (argv[1] === "pr" ? { exitCode: 0, stdout: pr } : { exitCode: 0, stdout: "[]" }),
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL);
        expect(watch.lastWakeReason).toContain("CI check(s) failed: test");
        expect(h.dispatched).toHaveLength(1);
        expect(h.dispatched[0]?.mode).toBe("queue");
        expect(h.dispatched[0]?.prompt).toContain("Failing checks: test");
        await h.poll(watch.id);
        expect(h.dispatched).toHaveLength(1);
        const restarted = h.makeFreshRuntime();
        try {
          await restarted.runPromise(restarted.runSync(PrWatchService.PrWatchService).pollAll());
          expect(h.dispatched).toHaveLength(1);
        } finally {
          await restarted.dispose();
        }
      },
    );
  });

  it("wakes on new review comments (including inline comments) and merge conflicts", async () => {
    let inline: ReadonlyArray<Record<string, unknown>> = [];
    const oldComment = {
      id: "c1",
      author: { login: "alice" },
      body: "Old",
      createdAt: "2026-11-27T11:00:00Z",
    };
    let pr = makeGhPr({ comments: [oldComment] });
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? { exitCode: 0, stdout: pr }
          : { exitCode: 0, stdout: JSON.stringify(inline) },
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL, "merged");
        expect(h.dispatched).toHaveLength(0);
        inline = [
          {
            id: 99,
            user: { login: "bob" },
            body: "Handle null",
            path: "src/index.ts",
            line: 14,
            created_at: "2026-11-27T12:05:00Z",
          },
        ];
        pr = makeGhPr({ mergeable: "CONFLICTING", comments: [oldComment] });
        const polled = await h.poll(watch.id);
        expect(h.dispatched).toHaveLength(1);
        expect(polled.lastWakeReason).toContain("1 new review comment(s) from bob");
        expect(polled.lastWakeReason).toContain("PR has merge conflicts");
        expect(h.dispatched[0]?.prompt).toContain("src/index.ts:14");
      },
    );
  });

  it("auto-settles on checks passing when until='checks', and stays watching until merged when until='merged'", async () => {
    let pr = makeGhPr({ statusCheckRollup: [ghCheck("lint", "IN_PROGRESS", null)] });
    await withHarness(
      (argv) => (argv[1] === "pr" ? { exitCode: 0, stdout: pr } : { exitCode: 0, stdout: "[]" }),
      async (h) => {
        const cw = await h.watchAndPoll(PR_URL, "checks");
        expect(cw.status).toBe("watching");
        pr = makeGhPr({ statusCheckRollup: [ghCheck("lint", "COMPLETED", "SUCCESS")] });
        expect(await h.poll(cw.id)).toMatchObject({
          status: "settled",
          lastWakeReason: "All CI checks passed",
        });

        const url43 = "https://github.com/acme/widgets/pull/43";
        pr = makeGhPr({
          number: 43,
          url: url43,
          statusCheckRollup: [ghCheck("lint", "IN_PROGRESS", null)],
        });
        const mw = await h.watchAndPoll(url43, "merged");
        pr = makeGhPr({
          number: 43,
          url: url43,
          statusCheckRollup: [ghCheck("lint", "COMPLETED", "SUCCESS")],
        });
        expect((await h.poll(mw.id)).status).toBe("watching");
        pr = makeGhPr({ number: 43, url: url43, state: "MERGED" });
        expect(await h.poll(mw.id)).toMatchObject({
          status: "settled",
          lastWakeReason: "PR merged",
        });
        expect(h.dispatched).toHaveLength(3);
      },
    );
  });

  it("tails CI failure logs, reruns failed checks, and supports HTTP routes, MCP tools, and GitLab", async () => {
    const glabMr = JSON.stringify({
      iid: 12,
      title: "GitLab MR",
      web_url: "https://gitlab.com/group/app/-/merge_requests/12",
      state: "opened",
      sha: "deadbeef",
      source_branch: "feat/gl",
      target_branch: "main",
      merge_status: "can_be_merged",
      head_pipeline: {
        id: 88,
        status: "running",
        jobs: [{ id: 881, name: "rspec", status: "running" }],
      },
      notes: [],
      updated_at: "2026-11-27T12:00:00Z",
    });
    await withHarness(
      (argv) => {
        if (argv[0] === "gh" && argv[1] === "pr")
          return {
            exitCode: 0,
            stdout: makeGhPr({
              statusCheckRollup: [
                ghCheck("unit-tests", "COMPLETED", "FAILURE", "777"),
                ghCheck("build", "COMPLETED", "FAILURE", "777"),
              ],
            }),
          };
        if (argv[0] === "gh" && argv[1] === "api") return { exitCode: 0, stdout: "[]" };
        if (argv[0] === "gh" && argv[1] === "run" && argv[2] === "view")
          return { exitCode: 0, stdout: "line 1\nline 2\nline 3\nline 4\nline 5\n" };
        if (argv[0] === "gh" && argv[1] === "run" && argv[2] === "rerun")
          return { exitCode: 0, stdout: "ok" };
        if (argv[0] === "glab" && argv[1] === "mr") return { exitCode: 0, stdout: glabMr };
        return { exitCode: 1, stdout: "", stderr: "not found" };
      },
      async (h) => {
        const logs = await h.run(h.svc.getCiLogs({ url: PR_URL, tailLines: 2 }));
        expect(logs.checks).toHaveLength(2);
        expect(logs.checks[0]?.log).toBe("line 4\nline 5");
        expect(h.cliCalls.filter((c) => c[1] === "run" && c[2] === "view")).toHaveLength(1);
        expect((await h.run(h.svc.rerunCi({ url: PR_URL }))).rerunRunIds).toEqual(["777"]);

        const callHttp = async (method: string, path: string, body?: unknown) => {
          const req = new Request(`http://scuttle.test${path}`, {
            method,
            ...(body !== undefined
              ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
              : {}),
          });
          const res = await h.run(handlePrWatchApiRequest(req, new URL(req.url)));
          const text = await res!.text();
          return { status: res!.status, json: text ? JSON.parse(text) : null };
        };
        const created = await callHttp("POST", "/api/pr-watches", {
          threadId: THREAD_ID,
          url: "https://gitlab.com/group/app/-/merge_requests/12",
        });
        expect(created.status).toBe(201);
        expect(
          (await callHttp("POST", `/api/pr-watches/${created.json.id}/poll`)).json.lastSnapshot,
        ).toMatchObject({ forge: "gitlab", pendingChecks: 1 });

        const ctx = { threadId: THREAD_ID, projectId: PROJECT_ID, createdAt: 0, lastSeenAt: 0 };
        expect(
          await dispatchPrWatchMcpTool("scuttle_pr_list_watches", {}, ctx, h.svc),
        ).toMatchObject({ watches: [{ forge: "gitlab", repo: "group/app", number: 12 }] });
        expect(
          await dispatchPrWatchMcpTool(
            "scuttle_pr_ci_logs",
            { url: PR_URL, tailLines: 1 },
            ctx,
            h.svc,
          ),
        ).toMatchObject({
          checks: [
            { name: "unit-tests", log: "line 5" },
            { name: "build", log: "line 5" },
          ],
        });
        expect((await callHttp("DELETE", `/api/pr-watches/${created.json.id}`)).status).toBe(204);
        expect(
          (await callHttp("DELETE", `/api/pr-watches/${PrWatchId.make("missing")}`)).status,
        ).toBe(404);
      },
    );
  });

  it("detects new failure on new headSha even if same check name failed on previous commit", async () => {
    let sha = "sha-1";
    await withHarness(
      (argv) =>
        argv[1] === "pr"
          ? {
              exitCode: 0,
              stdout: makeGhPr({
                headRefOid: sha,
                statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE")],
              }),
            }
          : { exitCode: 0, stdout: "[]" },
      async (h) => {
        const w = await h.watchAndPoll(PR_URL, "checks");
        expect(h.dispatched).toHaveLength(1);
        expect((await h.poll(w.id)).lastSnapshot?.headSha).toBe("sha-1");
        expect(h.dispatched).toHaveLength(1);
        sha = "sha-2";
        expect((await h.poll(w.id)).lastWakeReason).toBe("CI check(s) failed: test");
        expect(h.dispatched).toHaveLength(2);
      },
    );
  });
});
