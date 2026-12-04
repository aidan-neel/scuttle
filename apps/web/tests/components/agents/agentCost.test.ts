import { describe, expect, it } from "bun:test";
import type { Agent, AgentDelegation, DelegationLink, Thread } from "@scuttle/contracts";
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

const SIBLING: Agent = {
  ...AGENT,
  id: AgentId.make("agent-2"),
  name: "Harbor Pilot",
  primaryThreadId: ThreadId.make("sibling-primary"),
};

type Link = Pick<DelegationLink, "parentThreadId" | "childThreadId">;

const link = (parentThreadId: string, childThreadId: string): Link => ({
  parentThreadId: ThreadId.make(parentThreadId),
  childThreadId: ThreadId.make(childThreadId),
});

const summarize = (
  primary: Partial<Thread>,
  threads: ReadonlyArray<Thread> = [],
  delegations: ReadonlyArray<AgentDelegation> = [],
  links: ReadonlyArray<Link> = [],
) =>
  summarizeAgentCost({
    primaryThread: thread("primary", primary),
    delegations,
    links,
    agents: [AGENT, SIBLING],
    threads,
    providers: [],
  });

const ELSEWHERE = ProjectId.make("project-2");

describe("summarizeAgentCost", () => {
  it("totals the agent's thread and its workers, wherever the workers run", () => {
    const cost = summarize(
      { costUsd: 1 },
      [
        thread("worker", { costUsd: 4.36, projectId: ELSEWHERE }),
        thread("unrelated", { costUsd: 50, projectId: ELSEWHERE }),
      ],
      [delegationTo("worker")],
    );
    expect(cost.totalLabel).toBe("$5.36");
    expect(cost.threadCount).toBe(2);
    expect(cost.byThread.map((entry) => [entry.label, entry.costUsd])).toEqual([
      ["This thread", 1],
      ["Thread worker", 4.36],
    ]);
  });

  it("leaves out plain threads that only share the bot's project", () => {
    const plain = Array.from({ length: 13 }, (_, index) =>
      thread(`plain-${index}`, { costUsd: 5 }),
    );
    const cost = summarize({ costUsd: 0.82 }, plain);
    expect(cost.totalLabel).toBe("$0.82");
    expect(cost.threadCount).toBe(1);
  });

  it("keeps two bots in one project apart from each other and from plain threads", () => {
    const threads = [
      thread("primary", { costUsd: 20 }),
      thread("sibling-primary", { costUsd: 7 }),
      thread("worker", { costUsd: 3 }),
      thread("sibling-worker", { costUsd: 11 }),
      thread("plain", { costUsd: 65 }),
    ];
    const links = [link("primary", "worker"), link("sibling-primary", "sibling-worker")];
    const own = summarize({ costUsd: 20 }, threads, [], links);
    const sibling = summarizeAgentCost({
      primaryThread: thread("sibling-primary", { costUsd: 7 }),
      delegations: [],
      links,
      agents: [AGENT, SIBLING],
      threads,
      providers: [],
    });
    expect(own.byThread.map((entry) => entry.id)).toEqual(["primary", "worker"]);
    expect(own.totalLabel).toBe("$23.00");
    expect(sibling.byThread.map((entry) => entry.id)).toEqual([
      "sibling-primary",
      "sibling-worker",
    ]);
    expect(sibling.totalLabel).toBe("$18.00");
  });

  it("counts a worker once when both a delegation and a link name it", () => {
    const cost = summarize(
      { costUsd: 1 },
      [thread("primary", { costUsd: 1 }), thread("worker", { costUsd: 2 })],
      [delegationTo("worker")],
      [link("primary", "worker")],
    );
    expect(cost.totalLabel).toBe("$3.00");
    expect(cost.threadCount).toBe(2);
  });

  it("includes the workers' own sub-workers and stops on a link cycle", () => {
    const cost = summarize(
      { costUsd: 1 },
      [thread("worker", { costUsd: 2 }), thread("sub-worker", { costUsd: 4 })],
      [delegationTo("worker")],
      [link("worker", "sub-worker"), link("sub-worker", "worker"), link("sub-worker", "primary")],
    );
    expect(cost.totalLabel).toBe("$7.00");
    expect(cost.byThread.map((entry) => entry.id)).toEqual(["primary", "sub-worker", "worker"]);
  });

  it("never pulls in another bot's thread or its workers through a delegation edge", () => {
    const cost = summarize(
      { costUsd: 1 },
      [thread("sibling-primary", { costUsd: 9 }), thread("sibling-worker", { costUsd: 6 })],
      [],
      [link("primary", "sibling-primary"), link("sibling-primary", "sibling-worker")],
    );
    expect(cost.totalLabel).toBe("$1.00");
  });

  it("says pending only while a first run has spent nothing it can report", () => {
    expect(summarize({ status: RUNNING }).totalLabel).toBe("Pending");
    expect(summarize({ status: RUNNING, costUsd: 0.5 }).totalLabel).toBe("$0.50");
    expect(summarize({}).totalLabel).toBe("$0.00");
  });

  it("groups by model and runtime, most expensive first", () => {
    const cost = summarize(
      { costUsd: 1 },
      [
        thread("a", { costUsd: 2, runtime: "worktree" }),
        thread("b", { costUsd: 3, runtime: "worktree" }),
      ],
      [delegationTo("a"), delegationTo("b")],
    );
    expect(cost.byModel.map((entry) => [entry.subtitle, entry.costUsd])).toEqual([
      ["Worktree", 5],
      ["Local", 1],
    ]);
  });
});
