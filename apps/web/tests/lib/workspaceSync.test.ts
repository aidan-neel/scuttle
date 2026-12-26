import { describe, expect, test } from "bun:test";
import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ModelSelection,
  ServerPushEvent,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
} from "../../src/lib/workspaceReducer.ts";
import { createWorkspaceSync } from "../../src/lib/workspaceSync.ts";

const makeDelta = (delta: string, offset: number): ServerPushEvent => ({
  kind: "turn.delta",
  threadId: ThreadId.make("t-1"),
  turnId: TurnId.make("turn-1"),
  channel: "assistant",
  delta,
  offset,
});

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("createWorkspaceSync", () => {
  test("fast WS open triggers exactly one initial fetch and drains buffered events", async () => {
    let fetchCount = 0;
    let resolveFetch!: (ok: boolean) => void;
    const batches: Array<ReadonlyArray<ServerPushEvent>> = [];

    const sync = createWorkspaceSync({
      fetchWorkspace: () => {
        fetchCount += 1;
        return new Promise<boolean>((resolve) => {
          resolveFetch = resolve;
        });
      },
      onDispatchBatch: (events) => batches.push(events),
      fallbackDelayMs: 30,
    });

    sync.start();
    sync.handleWsOpen({ isReconnect: false });
    expect(fetchCount).toBe(1);

    sync.handleWsEvents([makeDelta("hi", 0)]);
    expect(batches).toHaveLength(0);

    resolveFetch(true);
    await delay(50);

    expect(fetchCount).toBe(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    sync.dispose();
  });

  test("slow WS catch-up buffers concurrent pushes until snapshot lands and retries if catch-up fails", async () => {
    let fetchCount = 0;
    let resolveCatchUp!: (ok: boolean) => void;
    const timeline: Array<string> = [];

    const sync = createWorkspaceSync({
      fetchWorkspace: () => {
        fetchCount += 1;
        if (fetchCount === 1) {
          timeline.push("fallback-loaded");
          return Promise.resolve(true);
        }
        if (fetchCount === 2) {
          return new Promise<boolean>((resolve) => {
            resolveCatchUp = (ok) => {
              timeline.push(ok ? "catchup-loaded" : "catchup-failed");
              resolve(ok);
            };
          });
        }
        timeline.push("catchup-retry-loaded");
        return Promise.resolve(true);
      },
      onDispatchBatch: () => {
        timeline.push("push-dispatched");
      },
      fallbackDelayMs: 15,
      retryBaseMs: 20,
      retryMaxMs: 40,
    });

    sync.start();
    await delay(35);
    expect(fetchCount).toBe(1);

    sync.handleWsOpen({ isReconnect: false });
    expect(fetchCount).toBe(2);

    sync.handleWsEvents([makeDelta("rename", 0)]);
    expect(timeline).toEqual(["fallback-loaded"]);

    resolveCatchUp(false);
    await delay(45);
    expect(fetchCount).toBe(3);
    expect(timeline).toEqual([
      "fallback-loaded",
      "catchup-failed",
      "push-dispatched",
      "catchup-retry-loaded",
    ]);
    sync.dispose();
  });

  test("concurrent push during succeeding catch-up replays after snapshot so newer push is not reverted", async () => {
    let fetchCount = 0;
    let resolveCatchUp!: (ok: boolean) => void;
    const timeline: Array<string> = [];

    const sync = createWorkspaceSync({
      fetchWorkspace: () => {
        fetchCount += 1;
        if (fetchCount === 1) {
          timeline.push("fallback-loaded");
          return Promise.resolve(true);
        }
        return new Promise<boolean>((resolve) => {
          resolveCatchUp = (ok) => {
            timeline.push("catchup-loaded");
            resolve(ok);
          };
        });
      },
      onDispatchBatch: () => {
        timeline.push("push-dispatched");
      },
      fallbackDelayMs: 15,
    });

    sync.start();
    await delay(35);
    sync.handleWsOpen({ isReconnect: false });
    sync.handleWsEvents([makeDelta("rename", 0)]);
    expect(timeline).toEqual(["fallback-loaded"]);

    resolveCatchUp(true);
    await delay(10);
    expect(timeline).toEqual(["fallback-loaded", "catchup-loaded", "push-dispatched"]);
    sync.dispose();
  });

  test("buffer overflow during a succeeding fetch drops stale batch, reports the loss and triggers one follow-up refresh", async () => {
    let fetchCount = 0;
    let missed = 0;
    const batches: Array<ReadonlyArray<ServerPushEvent>> = [];
    let releaseFirst!: (ok: boolean) => void;

    const sync = createWorkspaceSync({
      fetchWorkspace: () => {
        fetchCount += 1;
        if (fetchCount === 1) {
          return new Promise<boolean>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return Promise.resolve(true);
      },
      onDispatchBatch: (events) => batches.push(events),
      onEventsMissed: () => {
        missed += 1;
      },
      fallbackDelayMs: 100,
      maxBufferedEvents: 2,
    });

    sync.handleWsOpen({ isReconnect: false });
    expect(fetchCount).toBe(1);

    sync.handleWsEvents([makeDelta("a", 0), makeDelta("b", 1), makeDelta("c", 2)]);
    releaseFirst(true);

    await delay(20);
    expect(fetchCount).toBe(2);
    expect(batches).toHaveLength(0);
    expect(missed).toBe(1);
    sync.dispose();
  });

  test("failed initial fetch retries with backoff", async () => {
    let fetchCount = 0;
    const sync = createWorkspaceSync({
      fetchWorkspace: async () => {
        fetchCount += 1;
        return fetchCount >= 2;
      },
      onDispatchBatch: () => {},
      fallbackDelayMs: 100,
      retryBaseMs: 20,
      retryMaxMs: 40,
    });

    sync.handleWsOpen({ isReconnect: false });
    await delay(50);
    expect(fetchCount).toBe(2);
    sync.dispose();
  });

  test("reports events lost to a failed first fetch once the retry buffers again", async () => {
    const timeline: Array<string> = [];
    let failFirst!: () => void;
    const sync = createWorkspaceSync({
      fetchWorkspace: () => {
        timeline.push("fetch");
        return timeline.length === 1
          ? new Promise<boolean>((resolve) => {
              failFirst = () => resolve(false);
            })
          : Promise.resolve(true);
      },
      onDispatchBatch: () => timeline.push("dispatch"),
      onEventsMissed: () => timeline.push("missed"),
      fallbackDelayMs: 100,
      retryBaseMs: 5,
    });

    sync.handleWsOpen({ isReconnect: false });
    sync.handleWsEvents([makeDelta("lost", 0)]);
    failFirst();
    await delay(30);

    expect(timeline).toEqual(["fetch", "missed", "fetch"]);
    sync.dispose();
  });

  test("manual refresh uses the same sync coordinator and drains buffered events", async () => {
    let fetchCount = 0;
    let shouldSucceed = false;
    const batches: Array<ReadonlyArray<ServerPushEvent>> = [];

    const sync = createWorkspaceSync({
      fetchWorkspace: async () => {
        fetchCount += 1;
        return shouldSucceed;
      },
      onDispatchBatch: (events) => batches.push(events),
      fallbackDelayMs: 200,
      retryBaseMs: 500,
    });

    sync.handleWsOpen({ isReconnect: false });
    await delay(10);
    expect(fetchCount).toBe(1);

    shouldSucceed = true;
    await sync.refresh();
    expect(fetchCount).toBe(2);

    sync.handleWsEvents([makeDelta("live", 0)]);
    expect(batches).toHaveLength(1);
    sync.dispose();
  });

  test("ws reconnect triggers catch-up fetch after initial load", async () => {
    let fetchCount = 0;
    const sync = createWorkspaceSync({
      fetchWorkspace: async () => {
        fetchCount += 1;
        return true;
      },
      onDispatchBatch: () => {},
      fallbackDelayMs: 100,
    });

    sync.handleWsOpen({ isReconnect: false });
    await delay(10);
    expect(fetchCount).toBe(1);

    sync.handleWsOpen({ isReconnect: true });
    await delay(10);
    expect(fetchCount).toBe(2);
    sync.dispose();
  });

  test("startImmediately uses allowPrefetch on initial load and allowPrefetch=false on WS open reconciliation", async () => {
    const allowPrefetchCalls: Array<boolean | undefined> = [];
    const sync = createWorkspaceSync({
      fetchWorkspace: async (options) => {
        allowPrefetchCalls.push(options?.allowPrefetch);
        return true;
      },
      onDispatchBatch: () => {},
      startImmediately: true,
      fallbackDelayMs: 500,
    });

    sync.start();
    await delay(10);
    expect(allowPrefetchCalls).toEqual([true]);

    sync.handleWsOpen({ isReconnect: false });
    await delay(10);
    expect(allowPrefetchCalls).toEqual([true, false]);
    sync.dispose();
  });
});

describe("delegation push updates and pruning", () => {
  const selection: ModelSelection = {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
    effort: "high",
  };

  const makeDelegation = (
    id: string,
    parentThreadId: string,
    childThreadId: string,
    agentId?: AgentId,
  ): AgentDelegation => ({
    id: AgentDelegationId.make(id),
    ...(agentId ? { agentId } : {}),
    parentThreadId: ThreadId.make(parentThreadId),
    childThreadId: ThreadId.make(childThreadId),
    role: "medium",
    kind: "task",
    title: `Delegation ${id}`,
    brief: "Do the work",
    modelSelection: selection,
    status: "running",
    starting: false,
    bounceCount: 0,
    maxBounces: 3,
    createdAt: "2026-11-26T00:00:00.000Z",
  });

  test("agent.delegation.upserted updates threadDelegations, delegationLinks, and agentWork; thread.deleted prunes them", () => {
    const agent: Agent = {
      id: AgentId.make("a-1"),
      kind: "lead",
      projectId: ProjectId.make("proj-1"),
      projectName: "Scuttle",
      projectPath: "/tmp/scuttle",
      name: "Agent a-1",
      purpose: "Testing",
      primaryThreadId: ThreadId.make("t-agent"),
      runtime: "local",
      modelSelection: selection,
      modelStack: {},
      instructionsMd: "",
      pinned: false,
      needsAttention: false,
      createdAt: "2026-11-26T00:00:00.000Z",
      updatedAt: "2026-11-26T00:00:00.000Z",
    };

    let state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "agentDetailLoaded",
      detail: {
        agent,
        primaryThread: {
          thread: {
            id: agent.primaryThreadId,
            projectId: agent.projectId,
            projectName: "Scuttle",
            title: "Agent",
            runtime: "local",
            branch: "main",
            cwd: "/tmp/scuttle",
            modelSelection: selection,
            runtimeMode: "auto",
            interactionMode: "default",
            status: { kind: "idle" },
            createdAt: "2026-11-26T00:00:00.000Z",
            updatedAt: "2026-11-26T00:00:00.000Z",
          },
          turns: [],
        },
        memories: [],
        issues: [],
        delegations: [],
        checkIns: [],
      },
    });

    const threadDel = makeDelegation("del-1", "parent-1", "child-1");
    const agentDel = makeDelegation("del-2", "parent-2", "child-2", agent.id);
    state = reduceWorkspaceState(state, {
      kind: "pushBatch",
      events: [
        { kind: "agent.delegation.upserted", delegation: threadDel },
        { kind: "agent.delegation.upserted", delegation: agentDel },
        { kind: "agent.delegation.upserted", delegation: { ...threadDel, status: "completed" } },
      ],
    });
    expect(state.threadDelegations["parent-1"]?.[0]?.status).toBe("completed");
    expect(state.agentWork["a-1"]?.delegations).toEqual([agentDel]);
    expect(state.delegationLinks.map((l) => [l.delegationId, l.status])).toEqual([
      [agentDel.id, "running"],
      [threadDel.id, "completed"],
    ] satisfies ReadonlyArray<[DelegationLink["delegationId"], DelegationLink["status"]]>);

    state = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "parent-1",
      delegations: [threadDel],
    });
    state = reduceWorkspaceState(state, {
      kind: "pushBatch",
      events: [
        { kind: "thread.deleted", threadId: ThreadId.make("child-2") },
        { kind: "thread.deleted", threadId: ThreadId.make("parent-1") },
      ],
    });
    expect(state.delegationLinks).toEqual([]);
    expect(state.threadDelegations["parent-2"]).toEqual([]);
    expect(state.threadDelegations["parent-1"]).toBeUndefined();
    expect(state.threadDelegationEpochs["parent-1"]).toBeUndefined();
  });
});
