import { describe, expect, test } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
  type WorkspaceState,
} from "../../src/lib/workspaceReducer.ts";
import { makeAgent, makeDelegation, makeDetail, TEST_TIME } from "../support/workspaceFixtures.ts";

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
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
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
        primaryThread: makeDetail("t-a1", [], { title: "Agent" }),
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

const DELEGATION = makeDelegation("d1", {
  agentId: AgentId.make("captain-agent"),
  parentThreadId: ThreadId.make("captain"),
  childThreadId: ThreadId.make("child"),
  key: "SCUT-1",
  title: "Task",
  brief: "Brief",
  createdAt: "2026-11-29T10:00:00.000Z",
});

const pushDelegation = (state: WorkspaceState) =>
  reduceWorkspaceState(state, {
    kind: "push",
    event: { kind: "agent.delegation.upserted", delegation: DELEGATION },
  });

describe("delegation links", () => {
  test("a pushed delegation keeps its work key, so its bare key still links", () => {
    const state = pushDelegation(createInitialWorkspaceState());
    expect(state.delegationLinks[0]?.key).toBe("SCUT-1");
  });

  test("reloading links clears startup even if the worker is still running", () => {
    const state = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "push",
      event: { kind: "agent.delegation.upserted", delegation: { ...DELEGATION, starting: true } },
    });
    expect(state.delegationLinks[0]?.starting).toBe(true);
    const reconnected = reduceWorkspaceState(state, { kind: "wsReconnected" });
    const ready = reduceWorkspaceState(reconnected, {
      kind: "delegationLinksLoaded",
      syncEpoch: reconnected.syncEpoch,
      links: [{ ...state.delegationLinks[0]!, starting: false }],
    });
    expect(ready.threadDelegations["captain"]?.[0]?.starting).toBe(false);
  });

  test("links reloaded after a reconnect settle workers cached as running", () => {
    const withWork = reduceWorkspaceState(createInitialWorkspaceState(), {
      kind: "agentDetailLoaded",
      detail: {
        agent: makeAgent("captain-agent", "captain"),
        primaryThread: makeDetail("captain", [], { title: "Agent" }),
        memories: [],
        issues: [],
        delegations: [DELEGATION],
        checkIns: [],
      },
    });
    const reconnected = reduceWorkspaceState(pushDelegation(withWork), { kind: "wsReconnected" });
    const state = reduceWorkspaceState(reconnected, {
      kind: "delegationLinksLoaded",
      syncEpoch: reconnected.syncEpoch,
      links: [{ ...reconnected.delegationLinks[0]!, status: "canceled" }],
    });
    expect(state.threadDelegations["captain"]?.[0]?.status).toBe("canceled");
    expect(state.agentWork["captain-agent"]?.delegations[0]?.status).toBe("canceled");
  });
});
