import { Database } from "bun:sqlite";
import { expect, it, spyOn } from "bun:test";
import {
  EnvironmentHandoffId,
  EnvironmentId,
  MoveThreadEnvironmentResult,
  Project,
  type Thread,
} from "@scuttle/contracts";
import { AgentDelegationId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { dispatchEnvironmentMcpTool } from "../../src/mcp/environmentMcpTools.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";
import { RemoteEnvironmentClient } from "../../src/services/environment/remote/RemoteEnvironmentClient.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { enqueueTurn, listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { session } from "../support/threadOrchestrationHarness.ts";
import { waitUntil } from "../support/wait.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

const dirs = useTempDirs();
const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const moved = async (response: Response) => {
  if (!response.ok) throw new Error(await response.text());

  return Schema.decodeUnknownSync(MoveThreadEnvironmentResult)(await response.json());
};

const setup = async () => {
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({ ...initialProbingSnapshot(config), status: "ready", models: [] }),
  );
  const turn = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
    finalText: "Parsed.",
  }));
  const harness = await twoServerHarness();
  const run = harness.a.runtime.runPromise;
  const { db } = await run(SqliteDatabase);
  const projects = await run(ProjectService);
  const threads = await run(ThreadService);
  const project = await run(projects.ensureScratch({}));
  const create = (projectId = project.id) =>
    run(
      threads.createIdle({
        projectId,
        title: "Parser",
        modelSelection: SONNET_4_5,
        runtime: "local",
        branch: "main",
        interactionMode: "plan",
        runtimeMode: "approval-required",
      }),
    );
  const move = (thread: Thread, input: unknown) =>
    post(`${harness.a.url}/api/threads/${thread.id}/handoff-environment`, input);

  return {
    harness,
    run,
    db,
    projects,
    threads,
    create,
    move,
    [Symbol.asyncDispose]: async () => {
      await harness.stop();
      probe.mockRestore();
      turn.mockRestore();
    },
  };
};

it("checks reachability before changing a local thread and requires explicit discard to return offline", async () => {
  await using t = await setup();
  const thread = await t.create();
  t.harness.relay.setOffline(true);
  expect((await t.move(thread, { targetEnvironmentId: bId })).status).toBe(503);
  expect(readThreadById(t.db, thread.id)).toEqual(thread);

  t.harness.relay.setOffline(false);
  const away = await moved(await t.move(thread, { targetEnvironmentId: bId }));
  expect(away.thread.remoteThreadId).toBeDefined();
  t.harness.relay.setOffline(true);
  const blocked = await t.move(thread, { targetEnvironmentId: null });
  expect(blocked.status).toBe(503);
  expect(await blocked.text()).toContain("discardRemoteWork");
  expect(readThreadById(t.db, thread.id)).toEqual(away.thread);

  const back = await moved(
    await t.move(thread, { targetEnvironmentId: null, discardRemoteWork: true }),
  );
  expect(back.thread.id).toBe(thread.id);
  expect(back.thread.environment).toBeUndefined();
  expect(back.thread.remoteThreadId).toBeUndefined();
  using remote = new Database(t.harness.bPath);
  expect(readThreadById(remote, away.thread.remoteThreadId!)).not.toBeNull();
});

const gitProjects = async (t: Awaited<ReturnType<typeof setup>>) => {
  const root = dirs.make("scuttle-move-");
  const origin = "https://github.com/example/parser.git";
  const local = await t.run(t.projects.create({ path: makeTempGitRepo(root, "a", { origin }) }));
  const path = makeTempGitRepo(root, "b", { origin });
  const remote = Schema.decodeUnknownSync(Project)(
    await (await post(t.harness.b.url + "/api/projects", { path })).json(),
  );
  return { local, remote };
};

it("finishes a legacy binding using its saved summary and the matching Git project", async () => {
  await using t = await setup();
  const { local, remote } = await gitProjects(t);
  const thread = await t.create(local.id);
  t.db
    .query(
      "UPDATE threads SET environment_id = ?, environment_name = ?, active_summary = ? WHERE id = ?",
    )
    .run(bId, bId, "Saved handoff", thread.id);

  expect((await t.move(thread, { targetEnvironmentId: bId })).status).toBe(409);
  const result = await moved(await t.move(thread, { targetEnvironmentId: bId, finishMove: true }));
  expect(result.thread.cwd).toBe(remote.path);
  using db = new Database(t.harness.bPath);
  expect(readThreadById(db, result.thread.remoteThreadId!)).toMatchObject({
    projectId: remote.id,
    activeSummary: "Saved handoff",
    runtime: "local",
    runtimeMode: "approval-required",
    interactionMode: "plan",
  });
});

const completed = (db: Database, id: ThreadId, prompt: string) =>
  db
    .query("SELECT 1 FROM turns WHERE thread_id = ? AND user_message = ? AND status = 'completed'")
    .get(id, prompt) !== null;

it("moves a summary and queued messages to a matching checkout, then brings the latest work back to the same row", async () => {
  await using t = await setup();
  const { local, remote } = await gitProjects(t);
  const thread = await t.create(local.id);
  await t.run(t.threads.sendTurn(thread.id, { prompt: "Build a parser" }));
  await waitUntil(() => completed(t.db, thread.id, "Build a parser"));
  const outgoing = enqueueTurn(t.db, { threadId: thread.id, prompt: "Add JSON support" });
  const away = await moved(await t.move(thread, { targetEnvironmentId: bId }));
  const remoteId = away.thread.remoteThreadId!;
  expect(away.thread.environment?.id).toBe(bId);
  expect(remoteId).not.toBe(thread.id);
  expect(away.handoff.summary).toContain("Build a parser");
  expect(away.thread.cwd).toBe(remote.path);
  expect(listQueuedTurnsByThread(t.db, thread.id)).toEqual([]);
  expect(t.harness.relay.calls).toContain("POST /api/threads/handoff-import");

  using db = new Database(t.harness.bPath);
  await waitUntil(() => completed(db, remoteId, outgoing.prompt));
  expect(readThreadById(db, remoteId)).toMatchObject({
    projectId: remote.id,
    activeSummary: away.handoff.summary,
    runtime: "local",
  });
  const incoming = enqueueTurn(db, { threadId: remoteId, prompt: "Ship it" });
  const back = await moved(await t.move(thread, { targetEnvironmentId: null }));
  expect(back.thread.id).toBe(thread.id);
  expect(back.thread.environment).toBeUndefined();
  expect(back.thread.remoteThreadId).toBeUndefined();
  expect(back.thread.cwd).toBe(local.path);
  expect(back.thread.activeSummary).toContain(outgoing.prompt);
  expect(back.thread.activeSummary).toBe(readThreadById(db, remoteId)?.activeSummary);
  expect(t.harness.relay.calls).toContain(`POST /api/threads/${remoteId}/handoff-export`);
  await waitUntil(() => completed(t.db, thread.id, incoming.prompt));
  expect((await t.run(t.threads.getDetail(thread.id))).environmentHandoffs).toHaveLength(2);
}, 15000);

it("rejects a parent with live workers on immediate moves, queued moves and export", async () => {
  await using t = await setup();
  const parent = await t.create();
  const child = await t.create();
  insertDelegation(t.db, {
    id: AgentDelegationId.make(crypto.randomUUID()),
    parentThreadId: parent.id,
    childThreadId: child.id,
    role: "fast",
    kind: "task",
    status: "waiting_parent",
    title: "Parser",
    brief: "Review",
    modelSelection: SONNET_4_5,
    starting: false,
    bounceCount: 0,
    maxBounces: 3,
    createdAt: parent.createdAt,
  });

  for (const path of ["handoff-environment", "environment-move", "handoff-export"]) {
    const res = await post(`${t.harness.a.url}/api/threads/${parent.id}/${path}`, {
      targetEnvironmentId: bId,
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Wait for or cancel active workers before moving this thread.",
    });
  }
  expect(readThreadById(t.db, parent.id)).toEqual(parent);
});

it("aborts a zero-turn import when the binding loses the compare-and-swap race", async () => {
  await using t = await setup();
  const thread = await t.create();
  const queued = enqueueTurn(t.db, { threadId: thread.id, prompt: "Run once" });
  t.db.run(`CREATE TRIGGER race AFTER INSERT ON remote_requests WHEN NEW.kind = 'handoff'
    BEGIN UPDATE threads SET pending_environment_request_id = 'new' WHERE id = NEW.source_thread_id; END`);

  expect((await t.move(thread, { targetEnvironmentId: bId })).status).toBe(409);
  expect(listQueuedTurnsByThread(t.db, thread.id)).toEqual([queued]);
  expect(t.db.query("SELECT 1 FROM remote_requests").get()).toBeNull();
  expect(t.harness.relay.calls.some((call) => call.endsWith("/handoff-abort"))).toBe(true);
  using remote = new Database(t.harness.bPath);
  expect(remote.query("SELECT 1 FROM threads").get()).toBeNull();
});

it("retries completion with the queued payload after losing connectivity at bind", async () => {
  await using t = await setup();
  const thread = await t.create();
  const message = enqueueTurn(t.db, { threadId: thread.id, prompt: "Queued before disconnect" });
  const bus = await t.run(EventBus);
  const unsubscribe = bus.subscribe((event) => {
    if (event.kind === "thread.environmentHandoff") t.harness.relay.setOffline(true);
  });
  const away = await moved(await t.move(thread, { targetEnvironmentId: bId }));
  unsubscribe();
  expect(t.db.query("SELECT kind FROM remote_outbox").get()).toEqual({ kind: "handoff-complete" });
  expect(t.db.query("SELECT 1 FROM remote_requests").get()).toBeNull();

  t.harness.relay.setOffline(false);
  using db = new Database(t.harness.bPath);
  await waitUntil(() => completed(db, away.thread.remoteThreadId!, message.prompt));
  expect(t.db.query("SELECT 1 FROM remote_outbox").get()).toBeNull();
}, 15000);

it("recovers unbound and bound imports on restart and replays completion only once", async () => {
  await using t = await setup();
  const client = await t.run(RemoteEnvironmentClient);
  const thread = await t.create();
  const queued = [{ id: crypto.randomUUID(), content: "Recover this message" }];
  const importOnB = (handoffId: EnvironmentHandoffId) =>
    t.run(
      client.importHandoff(bId, {
        handoffId,
        source: null,
        sourceThreadId: thread.id,
        title: "Recover",
        project: { kind: "scratch" },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        modelSelection: thread.modelSelection,
        summary: "Saved",
        queued,
      }),
    );
  const pending = async () => {
    const requestId = EnvironmentHandoffId.make(crypto.randomUUID());
    const imported = await importOnB(requestId);
    const remoteThreadId = imported.thread.id;
    t.db
      .query(`INSERT INTO remote_requests
      (request_id,kind,environment_id,source_thread_id,payload_json,created_at)
      VALUES (?, 'handoff', ?, ?, ?, ?)`)
      .run(requestId, bId, thread.id, JSON.stringify({ remoteThreadId, queued }), thread.createdAt);
    expect((await importOnB(requestId)).thread.id).toBe(remoteThreadId);

    return remoteThreadId;
  };
  const unbound = await pending();
  const bound = await pending();
  t.db
    .query(
      "UPDATE threads SET environment_id = ?, environment_name = ?, remote_thread_id = ? WHERE id = ?",
    )
    .run(bId, bId, bound, thread.id);
  using remote = new Database(t.harness.bPath);
  expect(remote.query("SELECT 1 FROM queued_turns").get()).toBeNull();
  t.harness.relay.setOffline(true);
  const restarted = await t.harness.restartA();
  const run = restarted.runtime.runPromise;
  const { db } = await run(SqliteDatabase);
  expect(db.query("SELECT 1 FROM remote_requests").get()).toBeNull();
  expect(db.query("SELECT kind FROM remote_outbox ORDER BY kind").all()).toEqual([
    { kind: "handoff-abort" },
    { kind: "handoff-complete" },
  ]);

  t.harness.relay.setOffline(false);
  await waitUntil(() => !db.query("SELECT 1 FROM remote_outbox").get());
  expect(readThreadById(remote, unbound)).toBeNull();
  await waitUntil(() => completed(remote, bound, "Recover this message"));
  const retry = await run(RemoteEnvironmentClient);
  await run(retry.abortHandoff(bId, unbound));
  await run(retry.completeHandoff(bId, bound, queued));
  expect(
    remote.query("SELECT COUNT(*) AS n FROM queued_turns WHERE thread_id = ?").get(bound),
  ).toEqual({ n: 1 });
  const refused = await run(retry.abortHandoff(bId, bound).pipe(Effect.result));
  expect(refused).toMatchObject({ _tag: "Failure", failure: { status: 409 } });
  expect(readThreadById(remote, bound)).not.toBeNull();
}, 15000);

it("moves from B to C through A and returns the link to C's actual thread", async () => {
  await using t = await setup();
  const cId = EnvironmentId.make("env_c");
  const c = await t.harness.addPeer(cId, "C");
  const path = dirs.make("scuttle-c-project-");
  const project = Schema.decodeUnknownSync(Project)(
    await (await post(c.peer.url + "/api/projects", { path })).json(),
  );
  const thread = await t.create();
  const away = await moved(await t.move(thread, { targetEnvironmentId: bId }));
  using bDb = new Database(t.harness.bPath);
  const id = away.thread.remoteThreadId!;
  bDb.query("UPDATE threads SET active_summary = ? WHERE id = ?").run("Progress on B", id);
  const queued = enqueueTurn(bDb, { threadId: id, prompt: "Continue on C" });

  const result = await dispatchEnvironmentMcpTool(
    "scuttle_thread_handoff",
    {
      threadId: thread.id,
      targetEnvironmentId: cId,
      targetProjectId: project.id,
      targetCwd: "/ignored",
      discardRemoteWork: false,
    },
    session,
    {
      listEnvironments: async () => ({ environments: [] }),
      moveThread: (threadId, input) => t.run(t.threads.moveEnvironment(threadId, input)),
    },
  );
  const pointer = readThreadById(t.db, thread.id)!;
  expect(pointer.environment?.id).toBe(cId);
  expect(pointer.remoteThreadId).not.toBe(id);
  expect(result).toMatchObject({
    threadId: thread.id,
    remoteThreadId: pointer.remoteThreadId,
    link: `[Parser](scuttle-thread://${cId}/${pointer.remoteThreadId})`,
  });
  using cDb = new Database(c.path);
  const imported = readThreadById(cDb, pointer.remoteThreadId!)!;
  expect(imported.projectId).toBe(project.id);
  expect(imported.activeSummary).toContain("Progress on B");
  await waitUntil(() => completed(cDb, imported.id, queued.prompt));
}, 15000);
