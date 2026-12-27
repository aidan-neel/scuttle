import { describe, expect, test } from "bun:test";
import type { Agent, AgentDelegation, Thread } from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  ApprovalId,
  ProjectId,
  ProviderId,
  ThreadId,
} from "@scuttle/shared/ids";
import {
  countWorkingWorkers,
  findWorkersNeedingYou,
  formatAgentNeedsYouLabel,
  formatAgentWorkingLabel,
  resolveAgentActivityStatus,
} from "@/lib/agentStatus.ts";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-opus-5-5",
  effort: "high" as const,
};

const makeAgent = (overrides: Partial<Agent> = {}): Agent => ({
  id: AgentId.make("agent-1"),
  kind: "lead",
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  projectPath: "/tmp/scuttle",
  name: "Design",
  purpose: "UI craft",
  primaryThreadId: ThreadId.make("thread-1"),
  runtime: "local",
  modelSelection: MODEL,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: "2026-11-27T00:00:00.000Z",
  updatedAt: "2026-11-27T00:00:00.000Z",
  ...overrides,
});

const makeThread = (status: Thread["status"]): Thread => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  title: "Design",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection: MODEL,
  runtimeMode: "auto",
  interactionMode: "default",
  status,
  createdAt: "2026-11-27T00:00:00.000Z",
  updatedAt: "2026-11-27T00:00:00.000Z",
});

const makeDelegation = (status: AgentDelegation["status"]): AgentDelegation => ({
  id: AgentDelegationId.make("del-1"),
  agentId: AgentId.make("agent-1"),
  parentThreadId: ThreadId.make("thread-1"),
  childThreadId: ThreadId.make("thread-child"),
  role: "workhorse",
  kind: "task",
  title: "Subtask",
  brief: "Do work",
  modelSelection: MODEL,
  status,
  starting: false,
  bounceCount: 0,
  maxBounces: 3,
  createdAt: "2026-11-27T00:00:00.000Z",
});

describe("resolveAgentActivityStatus", () => {
  test("returns working when primary thread is running", () => {
    const status = resolveAgentActivityStatus(
      makeThread({ kind: "running", startedAt: "2026-11-27T00:00:00.000Z", phase: "working" }),
    );
    expect(status).toEqual({ kind: "working", activeDelegations: 0 });
  });

  test("ignores the summary count when no worker has a live thread", () => {
    const agent = makeAgent({ activeDelegationCount: 2 });
    const working = countWorkingWorkers(agent, [makeDelegation("running")], new Map());
    expect(resolveAgentActivityStatus(makeThread({ kind: "idle" }), working)).toEqual({
      kind: "idle",
    });
  });

  test("prioritizes needs-input over running delegations", () => {
    const status = resolveAgentActivityStatus(
      makeThread({ kind: "needs-input", approvalId: ApprovalId.make("app-1") }),
    );
    expect(status).toEqual({ kind: "needs-input", needsYou: 1 });
  });

  test("returns needs-input when workers wait on the user while the lead is idle", () => {
    const status = resolveAgentActivityStatus(makeThread({ kind: "idle" }), undefined, 2);
    expect(status).toEqual({ kind: "needs-input", needsYou: 2 });
  });

  test("adds the lead's own ask to its waiting workers", () => {
    const status = resolveAgentActivityStatus(
      makeThread({ kind: "needs-input", approvalId: ApprovalId.make("app-1") }),
      undefined,
      1,
    );
    expect(status).toEqual({ kind: "needs-input", needsYou: 2 });
  });

  test("surfaces error status when idle with no active delegations", () => {
    const status = resolveAgentActivityStatus(makeThread({ kind: "error", message: "boom" }));
    expect(status).toEqual({ kind: "error" });
  });

  test("formats working label with active delegation count when present", () => {
    expect(formatAgentWorkingLabel(0)).toBe("Working");
    expect(formatAgentWorkingLabel(2)).toBe("Working · 2");
  });

  test("formats the needs-you label with a count only when more than one thing waits", () => {
    expect(formatAgentNeedsYouLabel(1)).toBe("Needs you");
    expect(formatAgentNeedsYouLabel(2)).toBe("Needs you · 2");
  });
});

describe("findWorkersNeedingYou", () => {
  const agent = makeAgent();
  const delegation = (id: string, childThreadId: string, status: AgentDelegation["status"]) => ({
    ...makeDelegation(status),
    id: AgentDelegationId.make(id),
    childThreadId: ThreadId.make(childThreadId),
  });
  const statusById = (entries: ReadonlyArray<[string, Thread["status"]]>) =>
    new Map(entries.map(([id, status]) => [id, { status }]));
  const waiting: Thread["status"] = { kind: "needs-input", approvalId: ApprovalId.make("ap-1") };
  const running: Thread["status"] = {
    kind: "running",
    startedAt: "2026-11-27T00:00:00.000Z",
    phase: "working",
  };

  test("counts an idle child only during startup", () => {
    const worker = { ...delegation("d1", "w1", "running"), starting: true };
    const threads = statusById([["w1", { kind: "idle" }]]);
    expect(countWorkingWorkers(agent, [worker], threads)).toBe(1);
    expect(countWorkingWorkers(agent, [{ ...worker, starting: false }], threads)).toBe(0);
    expect(countWorkingWorkers(agent, [{ ...worker, status: "failed" }], threads)).toBe(0);
  });

  test("counts startup and live work but excludes the queue and stopped workers", () => {
    const workers = [
      { ...delegation("d1", "w1", "running"), starting: true },
      delegation("d2", "w2", "queued"),
      delegation("d3", "w3", "running"),
      delegation("d4", "w4", "failed"),
      delegation("d5", "w5", "canceled"),
    ];
    const threads = statusById([
      ["w1", { kind: "idle" }],
      ["w2", running],
      ["w3", running],
      ["w4", running],
      ["w5", running],
    ]);
    expect(countWorkingWorkers(agent, workers, threads)).toBe(2);
    expect(findWorkersNeedingYou(agent, workers, statusById([["w2", waiting]]))).toEqual([]);
  });

  test("counts only direct running workers with live threads", () => {
    expect(
      countWorkingWorkers(
        agent,
        [
          delegation("d1", "w1", "running"),
          delegation("d2", "w2", "running"),
          delegation("d3", "w3", "waiting_parent"),
          delegation("d4", "w4", "completed"),
        ],
        statusById([
          ["w1", waiting],
          ["w2", running],
          ["w3", running],
          ["w4", running],
        ]),
      ),
    ).toBe(1);
  });

  test("keeps active workers whose thread waits on the user", () => {
    const workers = findWorkersNeedingYou(
      agent,
      [
        delegation("d1", "w1", "running"),
        delegation("d2", "w2", "running"),
        delegation("d3", "w3", "completed"),
      ],
      statusById([
        ["w1", waiting],
        ["w2", running],
        ["w3", waiting],
      ]),
    );
    expect(workers.map((worker) => worker.childThreadId)).toEqual([ThreadId.make("w1")]);
  });

  test("ignores workers another thread started", () => {
    const other = { ...delegation("d1", "w1", "running"), parentThreadId: ThreadId.make("x") };
    expect(findWorkersNeedingYou(agent, [other], statusById([["w1", waiting]]))).toEqual([]);
  });

  test("counts a worker once when it appears in several sources", () => {
    const worker = delegation("d1", "w1", "running");
    const workers = findWorkersNeedingYou(agent, [worker, worker], statusById([["w1", waiting]]));
    expect(workers).toHaveLength(1);
  });
});
