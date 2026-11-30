import { describe, expect, it } from "bun:test";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import { AgentDelegationId, AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { summarizeAgentCost } from "../../../src/components/agents/agentCost.ts";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
} as const;

const PROJECT = ProjectId.make("project-1");

const thread = (id: string, overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make(id),
  projectId: PROJECT,
  projectName: "harbor",
  title: `Thread ${id}`,
  runtime: "local",
  branch: "main",
  cwd: "/tmp/harbor",
  modelSelection: MODEL,
  runtimeMode: "full-access",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-29T10:00:00.000Z",
  updatedAt: "2026-11-29T10:00:00.000Z",
  ...overrides,
});

const AGENT: Agent = {
  id: AgentId.make("agent-1"),
  projectId: PROJECT,
  projectName: "harbor",
  projectPath: "/tmp/harbor",
  name: "Harbor Captain",
  purpose: "Ships harbor",
  primaryThreadId: ThreadId.make("primary"),
  runtime: "local",
  modelSelection: MODEL,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: "2026-11-29T10:00:00.000Z",
  updatedAt: "2026-11-29T10:00:00.000Z",
};

const delegationTo = (childThreadId: string): AgentDelegation => ({
  id: AgentDelegationId.make(`delegation-${childThreadId}`),
  parentThreadId: AGENT.primaryThreadId,
  childThreadId: ThreadId.make(childThreadId),
  role: "medium",
  kind: "task",
  title: "Audit",
  brief: "Audit it",
  modelSelection: MODEL,
  status: "running",
  bounceCount: 0,
  maxBounces: 3,
  createdAt: "2026-11-29T10:00:00.000Z",
});

const RUNNING: Thread["status"] = {
  kind: "running",
  startedAt: "2026-11-29T10:00:00.000Z",
  phase: "working",
};

const summarize = (
  primary: Partial<Thread>,
  threads: ReadonlyArray<Thread> = [],
  delegations: ReadonlyArray<AgentDelegation> = [],
) =>
  summarizeAgentCost({
    agent: AGENT,
    primaryThread: thread("primary", primary),
    delegations,
    agents: [AGENT],
    threads,
    providers: [],
  });

const ELSEWHERE = ProjectId.make("project-2");

describe("summarizeAgentCost", () => {
  it("totals the agent's thread, its project's threads, and workers in other projects", () => {
    const cost = summarize(
      { costUsd: 1 },
      [
        thread("same-project", { costUsd: 2 }),
        thread("worker", { costUsd: 4.36, projectId: ELSEWHERE }),
        thread("unrelated", { costUsd: 50, projectId: ELSEWHERE }),
      ],
      [delegationTo("worker")],
    );
    expect(cost.totalLabel).toBe("$7.36");
    expect(cost.threadCount).toBe(3);
    expect(cost.byThread.map((entry) => [entry.label, entry.costUsd])).toEqual([
      ["This thread", 1],
      ["Thread worker", 4.36],
      ["Thread same-project", 2],
    ]);
  });

  it("says pending only while a first run has spent nothing it can report", () => {
    expect(summarize({ status: RUNNING }).totalLabel).toBe("Pending");
    expect(summarize({ status: RUNNING, costUsd: 0.5 }).totalLabel).toBe("$0.50");
    expect(summarize({}).totalLabel).toBe("$0.00");
  });

  it("groups by model and runtime, most expensive first", () => {
    const cost = summarize({ costUsd: 1 }, [
      thread("a", { costUsd: 2, runtime: "worktree" }),
      thread("b", { costUsd: 3, runtime: "worktree" }),
    ]);
    expect(cost.byModel.map((entry) => [entry.subtitle, entry.costUsd])).toEqual([
      ["Worktree", 5],
      ["Local", 1],
    ]);
  });
});
