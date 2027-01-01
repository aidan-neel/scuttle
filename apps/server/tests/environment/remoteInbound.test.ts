import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { dirname, join } from "node:path";
import {
  type InboundDelegationInput,
  InboundDelegationResult,
  type RemoteCaller,
  type ServerPushEvent,
  RemoteWorkerSnapshot,
} from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { readCallerProviderKind } from "../../src/services/antigravityOrchestration.ts";
import {
  checkDelegationDepth,
  delegationDepth,
  MAX_DELEGATION_DEPTH,
} from "../../src/services/agent/agentCrew.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { readInboundParent } from "../../src/services/environment/remote/inboundParents.ts";
import { remoteSession } from "../../src/services/environment/remote/remoteSession.ts";
import { RemoteEnvironmentClient } from "../../src/services/environment/remote/RemoteEnvironmentClient.ts";
import { EnvironmentTransport } from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { ProviderService } from "../../src/services/ProviderService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { MODELS, TOS } from "../support/antigravityHarness.ts";
import { apiRequest, SONNET_4_5 } from "../support/appRun.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { aId, bId, twoServerHarness } from "./twoServerHarness.ts";

const orchestrate = "/api/threads/orchestrate";
const inbound = "/api/threads/inbound-delegations";
const caller: RemoteCaller = {
  environment: { id: aId, name: "A" },
  threadId: ThreadId.make("captain-a"),
  title: "Review",
  providerKind: "claude",
  runtimeMode: "approval-required",
  depth: 0,
};
const input: InboundDelegationInput = {
  caller,
  project: { kind: "scratch" },
  requestId: "first",
  task: {
    title: "Check",
    brief: "Check the change",
    runtime: "local",
    runtimeMode: "auto",
    providerId: SONNET_4_5.providerId,
    model: SONNET_4_5.model,
  },
};
const decodeResult = Schema.decodeUnknownSync(InboundDelegationResult);

describe("inbound delegations", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const request = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await crew.run(apiRequest(method, path, body));
    if (!response) throw new Error(`No route for ${method} ${path}`);
    const result: unknown = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(status);
    return result;
  };

  const start = async (body = input) => decodeResult(await request("POST", inbound, body));

  it("replays the original response without starting a second worker", async () => {
    const first = await start();
    expect(first.workers).toHaveLength(1);
    await crew.started(input.task.title);
    expect(await start()).toEqual(first);
    expect(crew.inputs).toHaveLength(1);
    expect(first.workers[0]?.thread.runtimeMode).toBe("approval-required");
  });

  it("rejects an in-flight replay and retries a failed project resolution", async () => {
    crew.db
      .query(`INSERT INTO inbound_requests
        (origin_environment_id, request_id, kind, state, result_json, created_at) VALUES (?, 'busy', 'delegate', 'running', NULL, ?)`)
      .run(aId, new Date().toISOString());
    expect(await request("POST", inbound, { ...input, requestId: "busy" }, 409)).toEqual({
      error: "Request is already in progress",
    });

    const missing = { ...input, project: { kind: "id", projectId: "missing" } };
    expect(await request("POST", inbound, missing, 400)).toEqual({
      error: expect.stringContaining('Project "missing" was not found'),
    });
    expect(
      crew.db.query("SELECT state FROM inbound_requests WHERE request_id = 'first'").get(),
    ).toEqual({ state: "failed" });
    expect((await start()).workers).toHaveLength(1);
  });

  it("trusts the inbound kind over a colliding local Antigravity provider ID and refreshes metadata", async () => {
    const task = { ...input.task, ...MODELS.consumerAgy };
    const collision = { ...caller, providerId: task.providerId };
    const blocked = await request("POST", inbound, { ...input, caller: collision, task }, 400);
    expect(blocked).toEqual({ error: expect.stringContaining(TOS) });
    expect(crew.inputs).toHaveLength(0);

    const parent = crew.db
      .query<{ thread_id: string; project_id: string }, []>(
        "SELECT thread_id, project_id FROM inbound_parents",
      )
      .get()!;
    const session = remoteSession(parent.thread_id, parent.project_id);
    expect(session.providerId).toBeUndefined();
    expect(readCallerProviderKind(crew.db, { ...session, providerId: task.providerId })).toBe(
      "claude",
    );

    const switched: RemoteCaller = {
      ...caller,
      providerKind: "antigravity",
      depth: 1,
      runtimeMode: "auto",
    };
    const { workers } = await start({ ...input, caller: switched, task });
    expect(workers[0]?.delegation.parentThreadId).toBe(ThreadId.make(parent.thread_id));
    expect(workers[0]?.delegation.modelSelection.providerKind).toBe("antigravity");
    expect(readInboundParent(crew.db, parent.thread_id)).toMatchObject({
      callerProviderKind: "antigravity",
      originDepth: 1,
      originEnvironmentId: aId,
      originThreadId: caller.threadId,
    });
    expect(readThreadById(crew.db, parent.thread_id)).toMatchObject({
      title: "From A: Review",
      status: { kind: "idle" },
      runtime: "local",
      runtimeMode: "auto",
      environment: caller.environment,
      remoteThreadId: caller.threadId,
    });
    expect(
      await request("POST", orchestrate, {
        caller,
        tool: "scuttle_task_answer",
        args: { delegationId: workers[0]!.delegation.id, answer: "Continue" },
      }),
    ).toEqual({ kind: "error", message: expect.stringContaining(TOS) });
  });

  it("adds the origin depth to the local chain and rejects the next hop at the limit", async () => {
    const { workers } = await start({
      ...input,
      caller: { ...caller, depth: MAX_DELEGATION_DEPTH - 1 },
    });
    const worker = workers[0]!;
    expect(delegationDepth(crew.db, worker.thread.id)).toBe(MAX_DELEGATION_DEPTH);
    expect(checkDelegationDepth(crew.db, worker.thread.id)).toContain("at most");
    await expect(
      crew.run(
        crew.agents.delegateFromThread(worker.thread.id, { title: "Nested", brief: "Check" }),
      ),
    ).rejects.toThrow("at most");

    const tooDeep = {
      ...input,
      requestId: "deep",
      caller: { ...caller, depth: MAX_DELEGATION_DEPTH },
    };
    expect(await request("POST", inbound, tooDeep, 400)).toEqual({
      error: expect.stringContaining("at most"),
    });
    await request("POST", inbound, { ...input, caller: { ...caller, depth: -1 } }, 400);
  });

  it("localizes synced roles and panel seats before starting workers", async () => {
    const providers = await crew.run(ProviderService);
    const snapshots = await crew.run(providers.listSnapshots());
    const local = snapshots.find((provider) => provider.id === "claude")!;
    const model = MODELS.claude.model;
    spyOn(providers, "listSnapshots").mockReturnValue(
      Effect.succeed([
        {
          ...local,
          status: "ready",
          models: [{ slug: model, name: model, efforts: ["high"] }],
        },
      ]),
    );
    const foreign = { ...MODELS.claude, providerId: ProviderId.make("foreign") };
    crew.useStack({ medium: foreign, panel: [foreign, MODELS.codex] });
    const task = { title: "Review", brief: "Review", runtime: "local" } as const;
    const single = await start({ ...input, task });
    expect(single.workers[0]?.thread.modelSelection.providerId).toBe(local.id);
    expect(single.warnings[0]?.code).toBe("provider_localized");

    const child = single.workers[0]!.thread;
    const nested = await crew.mcp.delegateTask(
      { threadId: child.id, projectId: child.projectId, createdAt: 0, lastSeenAt: 0 },
      { ...task, title: "Nested" },
    );
    expect(nested.providerId).toBe(local.id);

    const panel = await start({ ...input, requestId: "panel", task: { ...task, role: "panel" } });
    expect(panel.workers[0]?.thread.modelSelection.providerId).toBe(local.id);
    expect(panel.failures).toEqual([
      { seat: expect.stringContaining("panel 2/2"), message: expect.stringContaining("codex") },
    ]);
    expect(panel.warnings.map((warning) => warning.code)).toContain("provider_localized");
  });

  it("keeps the worker blocked on a persisted question until the origin answers without a local turn", async () => {
    const first = await start();
    const { delegation, thread } = first.workers[0]!;
    const events: ServerPushEvent[] = [];
    const unsubscribe = crew.eventBus.subscribe((event) => events.push(event));
    let resumed = false;
    const pending = crew.mcp
      .dispatchExtension(
        "scuttle_ask_parent",
        { question: "Which file?" },
        { threadId: thread.id, projectId: thread.projectId, createdAt: 0, lastSeenAt: 0 },
      )
      .then((result) => {
        resumed = true;
        return result;
      });
    await until(() => events.some((event) => event.kind === "agent.delegation.question.upserted"));
    unsubscribe();
    expect(resumed).toBeFalse();
    const listed = Schema.decodeUnknownSync(Schema.Array(RemoteWorkerSnapshot))(
      await request("GET", inbound + "?origin=env_a&requestId=first"),
    );
    expect(listed[0]?.delegation.status).toBe("waiting_parent");
    expect(listed[0]?.questions).toMatchObject([{ question: "Which file?", status: "pending" }]);
    expect(listed[0]?.questions[0]?.parentTurnId).toBeUndefined();
    expect(await crew.turns(delegation.parentThreadId)).toHaveLength(0);

    const answer = {
      caller,
      tool: "scuttle_task_answer",
      args: { delegationId: delegation.id, answer: "README" },
    };
    expect(
      await request("POST", orchestrate, { ...answer, caller: { ...caller, environment: null } }),
    ).toMatchObject({ kind: "error" });
    expect(resumed).toBeFalse();
    expect(await request("POST", orchestrate, answer)).toMatchObject({
      kind: "ok",
      result: { status: "running" },
    });
    expect(await pending).toMatchObject({
      handled: true,
      result: { status: "answered", answer: "README" },
    });

    crew.finish(input.task.title);
    await until(() => readDelegationByDelegationId(crew.db, delegation.id)?.status === "completed");
    expect(
      crew.db
        .query("SELECT 1 FROM owed_wakeups WHERE thread_id = ?")
        .get(delegation.parentThreadId),
    ).toBeNull();
    expect(await crew.turns(delegation.parentThreadId)).toHaveLength(0);
    expect(await start()).toEqual(first);
  });

  it("separates request IDs by origin and lists only pending approvals for each child", async () => {
    const first = await start();
    const second = await start({ ...input, caller: { ...caller, environment: null } });
    const worker = second.workers[0]!;
    expect(worker.thread.id).not.toBe(first.workers[0]!.thread.id);
    expect(readThreadById(crew.db, worker.delegation.parentThreadId)?.title).toBe(
      "From remote: Review",
    );

    const turn = (await crew.turns(worker.thread.id))[0]!;
    crew.db
      .query(
        `INSERT INTO approvals (id, thread_id, turn_id, kind, title, options_json, status, created_at)
       VALUES ('pending-id', ?1, ?2, 'permission', 'Review files', '[]', 'pending', ?3),
              ('resolved-id', ?1, ?2, 'permission', 'Read file', '[]', 'approved', ?3)`,
      )
      .run(worker.thread.id, turn.id, new Date().toISOString());

    const list = async (origin: string) =>
      Schema.decodeUnknownSync(Schema.Array(RemoteWorkerSnapshot))(
        await request("GET", inbound + "?origin=" + origin),
      );
    expect((await list("remote"))[0]?.approvals.map((approval) => approval.id)).toEqual([
      ApprovalId.make("pending-id"),
    ]);
    expect((await list(aId))[0]?.approvals).toEqual([]);
  });

  it("uses B's project for thread and worktree tools and checks the calling provider", async () => {
    const project = { kind: "id", projectId: crew.project.id };
    const launch = (modelSelection: typeof MODELS.claude) =>
      request("POST", orchestrate, {
        caller,
        project,
        tool: "scuttle_thread_launch",
        args: { title: "Inspection", modelSelection, runtimeMode: "full-access" },
      });
    expect(await launch(MODELS.consumerAgy)).toEqual({
      kind: "error",
      message: expect.stringContaining(TOS),
    });

    const created = Schema.decodeUnknownSync(
      Schema.Struct({
        kind: Schema.Literal("ok"),
        result: Schema.Struct({ threadId: ThreadId }),
      }),
    )(await launch(MODELS.claude));
    const { threadId } = created.result;
    expect(readThreadById(crew.db, threadId)).toMatchObject({
      projectId: project.projectId,
      title: "Inspection",
      runtimeMode: caller.runtimeMode,
    });
    expect(
      await request("POST", orchestrate, {
        caller,
        tool: "scuttle_worktree_status",
        args: { threadId },
      }),
    ).toMatchObject({ kind: "ok", result: { threadId } });
    expect(
      await request("POST", orchestrate, {
        caller,
        tool: "scuttle_project_create",
        args: {
          source: {
            kind: "folder",
            path: join(dirname(crew.project.path), "fixture"),
            createIfMissing: true,
          },
        },
      }),
    ).toMatchObject({ kind: "ok", result: { name: "fixture" } });
  });

  it("rejects disallowed tools and cancellation of a local delegation", async () => {
    await request("POST", orchestrate, { caller, tool: "scuttle_tool_call", args: {} }, 400);
    const local = await crew.delegate("local");
    await request("POST", inbound + "/" + local.id + "/cancel", {}, 404);
    expect(
      await request("POST", orchestrate, {
        caller,
        tool: "scuttle_task_status",
        args: { delegationId: local.id },
      }),
    ).toMatchObject({ kind: "error" });
    expect(
      await request("POST", orchestrate, {
        caller,
        tool: "scuttle_thread_list",
        args: {},
        project: { kind: "id", projectId: crew.project.id },
      }),
    ).toMatchObject({ kind: "ok" });
  });
});

it("starts, lists, answers and cancels B's worker over the ConnectTunnel relay", async () => {
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ interrupted: true }), { once: true });
      }),
  );
  try {
    await using harness = await twoServerHarness();
    const { a, b, relay } = harness;
    const run = a.runtime.runPromise;
    const client = await run(RemoteEnvironmentClient);
    const transport = await run(EnvironmentTransport);
    const events: ServerPushEvent[] = [];
    const unsubscribe = await run(
      transport.subscribe(bId, { onEvent: (event) => events.push(event) }),
    );
    await until(() => relay.ready() === 1);

    const first = await run(client.startInboundDelegation(bId, input));
    expect(await run(client.startInboundDelegation(bId, input))).toEqual(first);
    const { delegation } = first.workers[0]!;
    const delegationId = delegation.id;
    const query = { origin: aId, requestId: input.requestId };
    expect(await run(client.listInboundDelegations(bId, query))).toHaveLength(1);
    expect(await run(client.listInboundDelegations(bId, { requestId: "other" }))).toEqual([]);

    const asking = signedInFetch(b)(`${b.url}/api/delegations/${delegationId}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Which branch?" }),
    });
    await until(() => events.some((event) => event.kind === "agent.delegation.question.upserted"));
    const status = await run(
      client.orchestrate(bId, {
        caller,
        tool: "scuttle_task_status",
        args: { childThreadId: delegation.childThreadId },
      }),
    );
    expect(status).toMatchObject({
      kind: "ok",
      result: { delegationId, status: "waiting_parent" },
    });
    const answer = await run(
      client.orchestrate(bId, {
        caller,
        tool: "scuttle_task_answer",
        args: { delegationId, answer: "main" },
      }),
    );
    expect(answer).toMatchObject({ kind: "ok", result: { status: "running" } });
    expect(await (await asking).json()).toMatchObject({ status: "answered", answer: "main" });

    const canceled = await run(client.cancelInboundDelegation(bId, delegationId, "Done"));
    expect(canceled.delegation.status).toBe("canceled");
    expect(canceled.questions[0]?.answer).toBe("main");
    expect(relay.calls).toContain("POST " + inbound);
    expect(relay.calls).toContain("GET " + inbound + "?origin=env_a&requestId=first");
    expect(relay.calls.filter((call) => call === "POST " + orchestrate)).toHaveLength(2);
    expect(relay.calls).toContain(`POST ${inbound}/${delegationId}/cancel`);
    unsubscribe();
  } finally {
    spy.mockRestore();
  }
}, 15000);
