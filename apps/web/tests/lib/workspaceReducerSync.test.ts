import { describe, expect, test } from "bun:test";
import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ModelSelection,
  ThreadDetail,
} from "@scuttle/contracts";
import { AgentDelegationId, AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
} from "../../src/lib/workspaceReducer.ts";

const DEFAULT_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

const makeDetail = (threadId: string): ThreadDetail => ({
  thread: {
    id: ThreadId.make(threadId),
    projectId: ProjectId.make("proj-1"),
    projectName: "Scuttle",
    title: `Thread ${threadId}`,
    runtime: "local",
    branch: "main",
    cwd: "/tmp/scuttle",
    modelSelection: DEFAULT_SELECTION,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
  },
  turns: [],
});

const makeAgent = (id: string, primaryThreadId: string): Agent => ({
  id: AgentId.make(id),
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  projectPath: "/tmp/scuttle",
  name: `Agent ${id}`,
  purpose: "Testing",
  primaryThreadId: ThreadId.make(primaryThreadId),
  runtime: "local",
  modelSelection: DEFAULT_SELECTION,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
});

describe("workspaceReducer syncEpoch and monotonic delegation merge", () => {
  test("discards stale syncEpoch responses after wsReconnected", () => {
    const agent = makeAgent("a-1", "t-agent");
    let state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "wsReconnected",
    });
    expect(state.syncEpoch).toBe(1);

    const afterStaleThread = reduceWorkspaceState(state, {
      kind: "threadDetailLoaded",
      detail: makeDetail("t-1"),
      syncEpoch: 0,
    });
    expect(afterStaleThread).toBe(state);
    expect(afterStaleThread.threadDetails["t-1"]).toBeUndefined();

    const afterStaleAgent = reduceWorkspaceState(state, {
      kind: "agentDetailLoaded",
      detail: {
        agent,
        primaryThread: makeDetail("t-agent"),
        memories: [],
        issues: [],
        delegations: [],
        checkIns: [],
      },
      syncEpoch: 0,
    });
    expect(afterStaleAgent).toBe(state);
    expect(afterStaleAgent.agentWork["a-1"]).toBeUndefined();

    const afterStaleLinks = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [],
      syncEpoch: 0,
    });
    expect(afterStaleLinks).toBe(state);
    expect(afterStaleLinks.delegationLinksEpoch).toBeNull();

    const afterStaleDelegations = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "t-1",
      delegations: [],
      syncEpoch: 0,
    });
    expect(afterStaleDelegations).toBe(state);
    expect(afterStaleDelegations.threadDelegationEpochs["t-1"]).toBeUndefined();

    state = reduceWorkspaceState(state, {
      kind: "threadDetailLoaded",
      detail: makeDetail("t-1"),
      syncEpoch: 1,
    });
    expect(state.threadDetails["t-1"]).toBeDefined();
    expect(state.threadDetailEpochs["t-1"]).toBe(1);
  });

  test("late running delegation HTTP snapshot cannot regress completed push and project.deleted prunes branchesByProject", () => {
    const runningDel: AgentDelegation = {
      id: AgentDelegationId.make("del-1"),
      parentThreadId: ThreadId.make("t-parent"),
      childThreadId: ThreadId.make("t-child-1"),
      role: "medium",
      kind: "task",
      key: "SCUT-1",
      title: "Task 1",
      brief: "Do work",
      modelSelection: DEFAULT_SELECTION,
      status: "running",
      bounceCount: 0,
      maxBounces: 3,
      createdAt: "2026-11-26T00:00:00.000Z",
    };
    const completedDel: AgentDelegation = {
      ...runningDel,
      status: "completed",
      completedAt: "2026-11-26T00:01:00.000Z",
    };
    const newerPushedDel: AgentDelegation = {
      ...runningDel,
      id: AgentDelegationId.make("del-2"),
      childThreadId: ThreadId.make("t-child-2"),
      title: "Task 2",
      createdAt: "2026-11-26T00:02:00.000Z",
    };

    let state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "pushBatch",
      events: [
        { kind: "agent.delegation.upserted", delegation: completedDel },
        { kind: "agent.delegation.upserted", delegation: newerPushedDel },
      ],
    });

    state = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "t-parent",
      delegations: [runningDel],
      syncEpoch: 0,
    });
    expect(state.threadDelegations["t-parent"]?.map((d) => [d.id, d.status])).toEqual([
      [newerPushedDel.id, "running"],
      [completedDel.id, "completed"],
    ]);

    const runningLink: DelegationLink = {
      delegationId: runningDel.id,
      parentThreadId: runningDel.parentThreadId,
      childThreadId: runningDel.childThreadId,
      status: "running",
      title: runningDel.title,
      role: runningDel.role,
      providerId: runningDel.modelSelection.providerId,
      model: runningDel.modelSelection.model,
    };
    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [runningLink],
      syncEpoch: 0,
    });
    expect(state.delegationLinks.map((l) => [l.delegationId, l.status])).toEqual([
      [newerPushedDel.id, "running"],
      [completedDel.id, "completed"],
    ]);

    state = reduceWorkspaceState(state, {
      kind: "loaded",
      projects: [
        {
          id: ProjectId.make("proj-1"),
          name: "Scuttle",
          path: "/tmp/scuttle",
          isGitRepo: true,
          defaultBranch: "main",
          createdAt: "2026-11-26T00:00:00.000Z",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
      ],
      threads: [],
      providers: [],
      agents: [],
    });
    state = reduceWorkspaceState(state, {
      kind: "branchesLoaded",
      projectId: "proj-1",
      branches: [{ name: "main", isCurrent: true, isDefault: true, isWorktree: false }],
    });
    expect(state.branchesByProject["proj-1"]).toHaveLength(1);
    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "project.deleted", projectId: ProjectId.make("proj-1") },
    });
    expect(state.branchesByProject["proj-1"]).toBeUndefined();
    state = reduceWorkspaceState(state, {
      kind: "branchesLoaded",
      projectId: "proj-1",
      branches: [{ name: "main", isCurrent: true, isDefault: true, isWorktree: false }],
    });
    expect(state.branchesByProject["proj-1"]).toBeUndefined();
  });

  test("reconnect snapshot updates waiting_parent to running at equal bounceCount and clears deleted delegations", () => {
    const waitingDel: AgentDelegation = {
      id: AgentDelegationId.make("del-1"),
      parentThreadId: ThreadId.make("t-parent"),
      childThreadId: ThreadId.make("t-child-1"),
      role: "medium",
      kind: "task",
      key: "SCUT-1",
      title: "Task 1",
      brief: "Do work",
      modelSelection: DEFAULT_SELECTION,
      status: "waiting_parent",
      bounceCount: 1,
      maxBounces: 3,
      createdAt: "2026-11-26T00:00:00.000Z",
    };
    const resumedDel: AgentDelegation = { ...waitingDel, status: "running" };
    const resumedLink: DelegationLink = {
      delegationId: resumedDel.id,
      parentThreadId: resumedDel.parentThreadId,
      childThreadId: resumedDel.childThreadId,
      status: "running",
      title: resumedDel.title,
      role: resumedDel.role,
      providerId: resumedDel.modelSelection.providerId,
      model: resumedDel.modelSelection.model,
    };

    let state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "push",
      event: { kind: "agent.delegation.upserted", delegation: waitingDel },
    });
    state = reduceWorkspaceState(state, { kind: "wsReconnected" });
    state = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "t-parent",
      delegations: [resumedDel],
      syncEpoch: 1,
    });
    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [resumedLink],
      syncEpoch: 1,
    });
    expect(state.threadDelegations["t-parent"]?.[0]?.status).toBe("running");
    expect(state.delegationLinks[0]?.status).toBe("running");

    // Empty reconnect snapshot clears delegations deleted while disconnected.
    state = reduceWorkspaceState(state, { kind: "wsReconnected" });
    state = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "t-parent",
      delegations: [],
      syncEpoch: 2,
    });
    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [],
      syncEpoch: 2,
    });
    expect(state.threadDelegations["t-parent"]).toEqual([]);
    expect(state.delegationLinks).toEqual([]);
  });

  test("same-epoch late delegation links preserve live WS transitions and thread.deleted blocks resurrection", () => {
    const runningDel: AgentDelegation = {
      id: AgentDelegationId.make("del-live"),
      parentThreadId: ThreadId.make("t-parent"),
      childThreadId: ThreadId.make("t-child-live"),
      role: "medium",
      kind: "task",
      key: "SCUT-1",
      title: "Live task",
      brief: "Do work",
      modelSelection: DEFAULT_SELECTION,
      status: "running",
      bounceCount: 0,
      maxBounces: 3,
      createdAt: "2026-11-26T00:00:00.000Z",
    };
    const waitingDel: AgentDelegation = { ...runningDel, status: "waiting_parent", bounceCount: 1 };
    const resumedDel: AgentDelegation = { ...waitingDel, status: "running" };
    const makeLink = (status: AgentDelegation["status"]): DelegationLink => ({
      delegationId: runningDel.id,
      parentThreadId: runningDel.parentThreadId,
      childThreadId: runningDel.childThreadId,
      status,
      title: runningDel.title,
      role: runningDel.role,
      providerId: runningDel.modelSelection.providerId,
      model: runningDel.modelSelection.model,
    });

    // WS pushed waiting_parent, then a late same-epoch HTTP snapshot reports older running.
    let state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "push",
      event: { kind: "agent.delegation.upserted", delegation: waitingDel },
    });
    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [makeLink("running")],
      syncEpoch: 0,
    });
    expect(state.delegationLinks[0]?.status).toBe("waiting_parent");

    // WS then pushes resumed running, then a late same-epoch HTTP snapshot reports older waiting_parent.
    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "agent.delegation.upserted", delegation: resumedDel },
    });
    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [makeLink("waiting_parent")],
      syncEpoch: 0,
    });
    expect(state.delegationLinks[0]?.status).toBe("running");

    // Deleting the child thread prevents same-epoch late HTTP snapshots from resurrecting it.
    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "thread.deleted", threadId: runningDel.childThreadId },
    });
    expect(state.delegationLinks).toEqual([]);
    expect(state.threadDelegations["t-parent"]).toEqual([]);

    state = reduceWorkspaceState(state, {
      kind: "delegationLinksLoaded",
      links: [makeLink("running")],
      syncEpoch: 0,
    });
    state = reduceWorkspaceState(state, {
      kind: "threadDelegationsLoaded",
      threadId: "t-parent",
      delegations: [resumedDel],
      syncEpoch: 0,
    });
    expect(state.delegationLinks).toEqual([]);
    expect(state.threadDelegations["t-parent"]).toEqual([]);
  });
});
