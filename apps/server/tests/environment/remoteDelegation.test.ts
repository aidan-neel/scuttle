import { Database } from "bun:sqlite";
import { expect, it, spyOn } from "bun:test";
import { mcpReadToolCacheKey } from "../../src/mcp/mcpReadCache.ts";
import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "../../src/mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { applySnapshot } from "../../src/services/environment/remote/applySnapshot.ts";
import { recoverStaleDelegations } from "../../src/services/agent/agentMaintenanceStore.ts";
import {
  countActiveDelegations,
  listActiveDelegationLinks,
  listQueuedDelegations,
  readPendingThreadQuestionForDelegation,
} from "../../src/services/agent/agentWorkStore.ts";
import { readRemoteDelegationById } from "../../src/services/environment/remote/remoteDelegationStore.ts";
import { readRemoteMirror } from "../../src/services/environment/remote/remoteMirror.ts";
import { RemoteEnvironmentClient } from "../../src/services/environment/remote/RemoteEnvironmentClient.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { ProjectService } from "../../src/services/ProjectService.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { waitUntil } from "../support/wait.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { aId, bId, twoServerHarness } from "./twoServerHarness.ts";

it("skips the SQLite read cache for a remote thread list", () => {
  expect(
    mcpReadToolCacheKey({
      tool: "scuttle_thread_list",
      args: { environmentId: bId },
      session: { threadId: "parent", projectId: "project", createdAt: 0, lastSeenAt: 0 },
      perfTrackingEnabled: false,
    }),
  ).toBeNull();
});

const task = {
  title: "Inspect",
  brief: "Check the change",
  runtime: "local",
  environmentId: bId,
  scratch: true,
};
const Single = Schema.Struct({
  delegationId: AgentDelegationId,
  childThreadId: ThreadId,
  link: Schema.String,
});
const decodeSingle = Schema.decodeUnknownSync(Single);
const decodeRpc = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({
      isError: Schema.Boolean,
      structuredContent: Schema.optionalKey(Schema.Unknown),
      content: Schema.Array(Schema.Struct({ text: Schema.String })),
    }),
  }),
);

const rpc = async (
  send: (request: Request) => Promise<Response>,
  url: string,
  authorization: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const response = await send(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const { result } = decodeRpc(await response.json());
  if (result.isError) throw new Error(result.content[0]?.text);

  return result.structuredContent;
};

const setup = async () => {
  const turns: HarnessTurnInput[] = [];
  const workers: { input: HarnessTurnInput; finish: (result: HarnessTurnResult) => void }[] = [];
  const probe = spyOn(claudeAdapter, "probe").mockImplementation((config) =>
    Effect.succeed({
      ...initialProbingSnapshot(config),
      status: "ready",
      models: [],
    }),
  );
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
    turns.push(input);
    if (
      !input.prompt.includes("Task (task): Inspect") &&
      !input.prompt.includes("Resume inspection")
    )
      return { finalText: "Done." };
    const gate = Promise.withResolvers<HarnessTurnResult>();
    workers.push({ input, finish: gate.resolve });
    input.signal.addEventListener("abort", () => gate.resolve({ interrupted: true }), {
      once: true,
    });
    return gate.promise;
  });
  const harness = await twoServerHarness();
  const { a } = harness;
  const run = a.runtime.runPromise;
  const { db } = await run(SqliteDatabase);
  const project = await run((await run(ProjectService)).ensureScratch({}));
  const parent = await run(
    (await run(ThreadService)).createIdle({
      projectId: project.id,
      title: "Parent",
      modelSelection: SONNET_4_5,
      runtime: "local",
      branch: "main",
    }),
  );
  const registry = makeMcpSessionRegistry();
  const token = registry.issueToken({
    threadId: parent.id,
    projectId: project.id,
    providerId: SONNET_4_5.providerId,
  });
  const handler = createScuttleMcpHandler({ registry, deps: await run(buildScuttleMcpDeps) });
  const call = (name: string, args: Record<string, unknown>) =>
    rpc(handler, a.url + "/mcp", token.authorizationHeader, name, args);
  const delegate = async () => {
    const result = decodeSingle(await call("scuttle_delegate_task", { ...task, ...SONNET_4_5 }));
    await waitUntil(() => workers.length > 0 && harness.relay.ready() > 0);
    return result;
  };

  return {
    harness,
    db,
    parent,
    workers,
    call,
    delegate,
    turns,
    wakeups: () => turns.filter((turn) => turn.prompt.includes("Scuttle woke you:")),
    [Symbol.asyncDispose]: async () => {
      for (const worker of workers) worker.finish({ interrupted: true });
      await harness.stop();
      spy.mockRestore();
      probe.mockRestore();
    },
  };
};

it("mirrors a worker, frees local capacity and wakes the parent once over the socket", async () => {
  await using t = await setup();
  const { delegationId, childThreadId, link } = await t.delegate();
  const local = readRemoteDelegationById(t.db, delegationId)!;
  expect(link).toContain(`scuttle-thread://${childThreadId}`);
  expect(local.remote.environment.id).toBe(bId);
  expect(listActiveDelegationLinks(t.db)[0]?.remote).toEqual(local.remote);
  expect(readThreadById(t.db, childThreadId)).toMatchObject({
    remoteThreadId: local.remote.threadId,
    projectId: t.parent.projectId,
  });
  expect(countActiveDelegations(t.db)).toBe(0);
  t.db.run("UPDATE agent_delegations SET status = 'queued'");
  expect(listQueuedDelegations(t.db)).toEqual([]);
  t.db.run("UPDATE agent_delegations SET status = 'running'");
  expect(recoverStaleDelegations(t.db)).toEqual({ queued: [], canceled: [], settle: [] });

  t.workers[0]!.finish({ finalText: "Checked", costUsd: 3 });
  await waitUntil(() => t.wakeups().length === 1 && t.harness.relay.sockets() === 0);
  expect(readRemoteDelegationById(t.db, delegationId)).toMatchObject({
    status: "completed",
    resultSummary: "Checked",
  });
  expect(readThreadById(t.db, childThreadId)?.costUsd).toBeUndefined();
  expect(t.db.query("SELECT 1 FROM remote_requests").get()).toBeNull();
}, 15000);

it("waits for all remote panel seats before waking once", async () => {
  await using t = await setup();
  using db = new Database(t.harness.bPath);
  expect(
    (
      await signedInFetch(t.harness.b)(t.harness.b.url + "/api/providers/claude", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      })
    ).ok,
  ).toBe(true);
  writeModelStackEnabled(db, true);
  writeModelTierScope(
    db,
    { kind: "global" },
    { panel: [SONNET_4_5, { ...SONNET_4_5, model: "other" }] },
  );
  const response = await t.call("scuttle_delegate_task", { ...task, role: "panel" });
  const { delegations } = Schema.decodeUnknownSync(
    Schema.Struct({ delegations: Schema.Array(Single) }),
  )(response);
  expect(delegations).toHaveLength(2);
  await waitUntil(() => t.workers.length === 2 && t.harness.relay.ready() > 0);
  t.workers[0]!.finish({ finalText: "First" });
  await waitUntil(
    () => !!t.db.query("SELECT 1 FROM agent_delegations WHERE status = 'completed'").get(),
  );
  expect(t.wakeups()).toHaveLength(0);
  expect(
    t.db.query("SELECT DISTINCT batch_id FROM agent_delegations WHERE batch_id IS NOT NULL").all(),
  ).toHaveLength(1);
  t.workers[1]!.finish({ finalText: "Second" });
  await waitUntil(() => t.wakeups().length === 1);
  expect(
    t.db.query("SELECT 1 FROM agent_delegations WHERE status = 'completed'").all(),
  ).toHaveLength(2);
}, 15000);

it("reattaches after A restarts with a running worker", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();
  const a = await t.harness.restartA();
  const { db } = await a.runtime.runPromise(SqliteDatabase);
  await waitUntil(() => t.harness.relay.ready() >= 2);
  expect(readRemoteDelegationById(db, delegationId)?.status).toBe("running");
  t.workers[0]!.finish({ finalText: "After restart" });
  await waitUntil(() => readRemoteDelegationById(db, delegationId)?.status === "completed");
  await waitUntil(() => t.wakeups().length === 1);
}, 15000);

it("retains a stale mirror offline and catches up on reconnect", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();
  t.harness.relay.setOffline(true);
  expect(await t.call("scuttle_task_status", { delegationId })).toMatchObject({
    status: "running",
    sync: { kind: "stale" },
  });
  t.workers[0]!.finish({ finalText: "Offline report" });
  t.harness.relay.setOffline(false);
  await waitUntil(() => readRemoteDelegationById(t.db, delegationId)?.status === "completed");
  expect(readRemoteMirror(t.db, delegationId)?.sync.kind).toBe("live");
}, 15000);

const inboundStatus = async (harness: Awaited<ReturnType<typeof twoServerHarness>>) => {
  const run = harness.a.runtime.runPromise;
  const client = await run(RemoteEnvironmentClient);

  return (await run(client.listInboundDelegations(bId, { origin: aId })))[0]?.delegation.status;
};

it("cancels immediately offline, ignores a late snapshot, and retries delivery to B", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();
  const run = t.harness.a.runtime.runPromise;
  const client = await run(RemoteEnvironmentClient);
  const [late] = await run(client.listInboundDelegations(bId, { origin: aId }));
  t.harness.relay.setOffline(true);
  expect(await t.call("scuttle_task_cancel", { delegationId })).toMatchObject({
    status: "canceled",
  });
  expect(applySnapshot(t.db, delegationId, late!, 0, 1)).toBeNull();
  expect(applySnapshot(t.db, delegationId, late!, 1, 1)).toBeNull();
  const queued = () => t.db.query("SELECT attempts FROM remote_outbox WHERE kind = 'cancel'").get();
  expect(queued()).toEqual({ attempts: 0 });
  await waitUntil(
    () =>
      !!t.db
        .query("SELECT 1 FROM remote_outbox WHERE attempts > 0 AND last_error IS NOT NULL")
        .get(),
  );
  t.harness.relay.setOffline(false);
  expect(await t.call("scuttle_task_status", { delegationId })).toMatchObject({
    status: "canceled",
  });
  await waitUntil(() => queued() === null);
  expect(await inboundStatus(t.harness)).toBe("canceled");
  expect(readRemoteDelegationById(t.db, delegationId)?.status).toBe("canceled");
}, 15000);

it("mirrors a worker's MCP question and sends the parent answer back to B", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();
  const mcp = t.workers[0]!.input.mcpServer!;
  const answer = rpc((req) => fetch(req), mcp.url, mcp.authorizationHeader, "scuttle_ask_parent", {
    question: "Which branch?",
  });
  const pending = () => readPendingThreadQuestionForDelegation(t.db, delegationId);
  await waitUntil(() => t.turns.some((turn) => turn.prompt.includes("Which branch?")));
  expect(pending()?.question).toBe("Which branch?");
  recoverStaleDelegations(t.db);
  expect(pending()?.status).toBe("pending");
  expect(await t.call("scuttle_task_answer", { delegationId, answer: "main" })).toMatchObject({
    status: "running",
  });
  expect(await answer).toMatchObject({ status: "answered", answer: "main" });
  expect(pending()).toBeNull();
  t.workers[0]!.finish({ finalText: "Question resolved" });
  await waitUntil(() => readRemoteDelegationById(t.db, delegationId)?.status === "completed");
}, 15000);

it("queues a message for a running remote worker and wakes the parent after it", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();

  expect(
    await t.call("scuttle_task_message", { delegationId, message: "Resume inspection of docs" }),
  ).toMatchObject({ status: "running", delivery: "queued", queuedMessages: 1 });
  expect(t.workers).toHaveLength(1);

  t.workers[0]!.finish({ finalText: "First part" });
  await waitUntil(() => t.workers.length === 2);
  expect(readRemoteDelegationById(t.db, delegationId)?.status).toBe("running");
  expect(t.wakeups()).toHaveLength(0);

  t.workers[1]!.finish({ finalText: "Both parts" });
  await waitUntil(() => t.wakeups().length === 1);
  expect(readRemoteDelegationById(t.db, delegationId)).toMatchObject({
    status: "completed",
    resultSummary: "Both parts",
  });
}, 15000);

it("delivers a cancellation queued by the parent delete trigger", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();
  t.db.query("DELETE FROM threads WHERE id = ?").run(t.parent.id);
  expect(readRemoteDelegationById(t.db, delegationId)).toBeNull();
  expect(t.db.query("SELECT kind FROM remote_outbox").get()).toEqual({ kind: "cancel" });
  await waitUntil(() => !t.db.query("SELECT 1 FROM remote_outbox").get());
  expect(await inboundStatus(t.harness)).toBe("canceled");
}, 15000);

it("routes capabilities and thread tools over the relay and never caches remote reads", async () => {
  await using t = await setup();
  const remote = (name: string, args: Record<string, unknown> = {}) =>
    t.call("scuttle_" + name, { ...args, environmentId: bId });
  expect(await remote("capabilities")).toMatchObject({ serverVersion: "0.7.2-test-b" });
  const launch = await remote("thread_launch", {
    modelSelection: SONNET_4_5,
    title: "Remote thread",
    scratch: true,
  });
  const { threadId } = Schema.decodeUnknownSync(Schema.Struct({ threadId: ThreadId }))(launch);
  const link = expect.stringContaining(`scuttle-thread://${bId}/${threadId}`);
  expect(launch).toMatchObject({ link });
  expect(await remote("thread_send", { threadId, message: "Hello" })).toMatchObject({ link });
  expect(await remote("thread_wait", { threadId, timeoutMs: 5000 })).toMatchObject({
    link,
    timedOut: false,
  });
  const read = () => remote("thread_read", { threadId });
  expect(await read()).toMatchObject({ link, totalTurns: 1 });
  const count = t.harness.relay.calls.length;
  expect(await read()).toMatchObject({ link, totalTurns: 1 });
  expect(t.harness.relay.calls.length).toBeGreaterThan(count);
  expect(await remote("thread_list")).toMatchObject({
    threads: expect.arrayContaining([expect.objectContaining({ link })]),
  });
  expect(await remote("project_list", { includeScratch: true })).toMatchObject({
    projects: expect.any(Array),
  });
  await expect(remote("perf_query")).rejects.toThrow("does not support environmentId");
}, 15000);

it("adopts the already running worker after a lost launch reply", async () => {
  await using t = await setup();
  t.harness.relay.dropLaunchReply("once");
  const { delegationId } = await t.delegate();
  expect(readRemoteDelegationById(t.db, delegationId)?.status).toBe("running");
  expect(t.workers).toHaveLength(1);
  expect(t.db.query("SELECT 1 FROM remote_requests").get()).toBeNull();
  await t.call("scuttle_task_cancel", { delegationId });
}, 15000);

it("returns B's running worker when the same task is delegated again", async () => {
  await using t = await setup();
  const { delegationId } = await t.delegate();

  expect(await t.call("scuttle_delegate_task", { ...task, ...SONNET_4_5 })).toMatchObject({
    delegationId,
    existing: true,
    remote: { environment: { id: bId } },
  });
  expect(t.workers).toHaveLength(1);
  await t.call("scuttle_task_cancel", { delegationId });
}, 15000);

it("recovers an unconfirmed launch from the durable request after restart", async () => {
  await using t = await setup();
  t.harness.relay.dropLaunchReply("offline");
  await expect(t.delegate()).rejects.toThrow("unconfirmed");
  expect(t.db.query("SELECT 1 FROM remote_requests").get()).not.toBeNull();
  t.harness.relay.setOffline(false);
  const a = await t.harness.restartA();
  const { db } = await a.runtime.runPromise(SqliteDatabase);
  await waitUntil(() => listActiveDelegationLinks(db).length === 1 && t.workers.length === 1);
  expect(db.query("SELECT 1 FROM remote_requests").get()).toBeNull();
  t.workers[0]!.finish({ finalText: "Recovered" });
  await waitUntil(() => t.wakeups().length === 1);
  expect(t.workers).toHaveLength(1);
}, 15000);

it("keeps approvals in the mirror, stops remote crew, and reopens only on a message", async () => {
  await using t = await setup();
  const { delegationId, childThreadId } = await t.delegate();
  const run = t.harness.a.runtime.runPromise;
  const agents = await run(AgentService);
  using db = new Database(t.harness.bPath);
  db.query(`INSERT INTO approvals (id,thread_id,turn_id,kind,title,options_json,status,created_at)
    SELECT 'a1',thread_id,id,'permission','Review files','[]','pending',started_at FROM turns WHERE status = 'running'`).run();
  const status = await t.call("scuttle_task_status", { childThreadId });
  expect(status).toMatchObject({ delegationId, pendingApprovals: [{ title: "Review files" }] });
  expect(await run(agents.listCrewApprovals(t.parent.id))).toMatchObject([
    { childThreadId, delegationId, approval: { title: "Review files" } },
  ]);
  expect(t.db.query("SELECT 1 FROM approvals").get()).toBeNull();
  expect(await run(agents.stopWorkers(t.parent.id))).toMatchObject([
    { id: delegationId, status: "canceled" },
  ]);
  expect(await inboundStatus(t.harness)).toBe("canceled");
  expect(
    await t.call("scuttle_task_message", { delegationId, message: "Resume inspection" }),
  ).toMatchObject({ delegationId, status: "running" });
  await waitUntil(() => t.workers.length === 2);
  t.workers[1]!.finish({ finalText: "Finished again" });
  await waitUntil(() => readRemoteDelegationById(t.db, delegationId)?.status === "completed");
}, 15000);
