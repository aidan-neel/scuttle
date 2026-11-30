import { describe, expect, test } from "bun:test";
import type { Agent, AgentIssue, ModelSelection, ThreadDetail } from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  AgentIssueId,
  ProjectId,
  ProviderId,
  ThreadId,
} from "@scuttle/shared/ids";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
} from "../../src/lib/workspaceReducer.ts";

const MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

const makeAgent = (id: string, primaryThreadId: string): Agent => ({
  id: AgentId.make(id),
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  projectPath: "/tmp/scuttle",
  name: `Agent ${id}`,
  purpose: "Testing",
  primaryThreadId: ThreadId.make(primaryThreadId),
  runtime: "local",
  modelSelection: MODEL,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
});

const makeIssue = (id: string, agentId: string, state: AgentIssue["state"]): AgentIssue => ({
  id: AgentIssueId.make(id),
  agentId: AgentId.make(agentId),
  key: id.toUpperCase(),
  title: id,
  description: "",
  state,
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
});

const makePrimaryThread = (threadId: string): ThreadDetail => ({
  thread: {
    id: ThreadId.make(threadId),
    projectId: ProjectId.make("proj-1"),
    projectName: "Scuttle",
    title: "Agent",
    runtime: "local",
    branch: "main",
    cwd: "/tmp/scuttle",
    modelSelection: MODEL,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
  },
  turns: [],
});

describe("needsYouIssueCount", () => {
  test("stays in sync across loaded, agentDetailLoaded, issue upsert/delete, and agent deletion", () => {
    const a1 = makeAgent("a1", "t-a1");
    const a2 = makeAgent("a2", "t-a2");

    let state = createInitialWorkspaceState();
    expect(state.needsYouIssueCount).toBe(0);

    state = reduceWorkspaceState(state, {
      kind: "loaded",
      projects: [],
      threads: [],
      providers: [],
      agents: [a1, a2],
      issues: [
        makeIssue("i1", "a1", "needs_you"),
        makeIssue("i2", "a1", "backlog"),
        makeIssue("i3", "a2", "needs_you"),
      ],
    });
    expect(state.needsYouIssueCount).toBe(2);

    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "agent.issue.upserted", issue: makeIssue("i2", "a1", "needs_you") },
    });
    expect(state.needsYouIssueCount).toBe(3);

    state = reduceWorkspaceState(state, {
      kind: "agentDetailLoaded",
      detail: {
        agent: a1,
        primaryThread: makePrimaryThread("t-a1"),
        memories: [],
        issues: [makeIssue("i1", "a1", "done"), makeIssue("i2", "a1", "needs_you")],
        delegations: [],
        checkIns: [],
      },
    });
    expect(state.needsYouIssueCount).toBe(2);

    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "agent.issue.deleted", agentId: a1.id, issueId: AgentIssueId.make("i2") },
    });
    expect(state.needsYouIssueCount).toBe(1);

    state = reduceWorkspaceState(state, {
      kind: "push",
      event: { kind: "agent.deleted", agentId: a2.id },
    });
    expect(state.needsYouIssueCount).toBe(0);
  });
});

describe("delegation links", () => {
  test("a pushed delegation keeps its work key, so its bare key still links", () => {
    const state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "push",
      event: {
        kind: "agent.delegation.upserted",
        delegation: {
          id: AgentDelegationId.make("d1"),
          parentThreadId: ThreadId.make("captain"),
          childThreadId: ThreadId.make("child"),
          key: "SCUT-1",
          role: "medium",
          kind: "task",
          title: "Task",
          brief: "Brief",
          modelSelection: MODEL,
          status: "running",
          bounceCount: 0,
          maxBounces: 3,
          createdAt: "2026-11-29T10:00:00.000Z",
        },
      },
    });
    expect(state.delegationLinks[0]?.key).toBe("SCUT-1");
  });
});
