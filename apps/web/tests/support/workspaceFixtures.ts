import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ModelSelection,
  Thread,
  ThreadDetail,
  ThreadTurn,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  ProjectId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";

export const TEST_TIME = "2026-11-26T00:00:00.000Z";

export const TEST_MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

export const makeThread = (id: string, overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  title: `Thread ${id}`,
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection: TEST_MODEL,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  ...overrides,
});

export const makeTurn = (
  threadId: string,
  turnId: string,
  overrides: Partial<ThreadTurn> = {},
): ThreadTurn => ({
  id: TurnId.make(turnId),
  threadId: ThreadId.make(threadId),
  userMessage: "hi",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: TEST_TIME,
  modelSelection: TEST_MODEL,
  activities: [],
  approvals: [],
  ...overrides,
});

export const makeDetail = (
  threadId: string,
  turns: ReadonlyArray<ThreadTurn> = [],
  threadOverrides: Partial<Thread> = {},
): ThreadDetail => ({
  thread: makeThread(threadId, threadOverrides),
  turns,
});

export const makeAgent = (
  id: string,
  primaryThreadId: string,
  overrides: Partial<Agent> = {},
): Agent => ({
  id: AgentId.make(id),
  kind: "lead",
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  projectPath: "/tmp/scuttle",
  name: `Agent ${id}`,
  purpose: "Testing",
  primaryThreadId: ThreadId.make(primaryThreadId),
  runtime: "local",
  modelSelection: TEST_MODEL,
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  ...overrides,
});

export const makeDelegation = (
  id: string,
  overrides: Partial<AgentDelegation> = {},
): AgentDelegation => ({
  id: AgentDelegationId.make(id),
  parentThreadId: ThreadId.make("t-parent"),
  childThreadId: ThreadId.make("t-child-1"),
  role: "medium",
  kind: "task",
  title: "Task 1",
  brief: "Do work",
  modelSelection: TEST_MODEL,
  status: "running",
  starting: false,
  bounceCount: 0,
  maxBounces: 3,
  createdAt: TEST_TIME,
  ...overrides,
});

export const linkOf = (
  delegation: AgentDelegation,
  status: AgentDelegation["status"] = delegation.status,
): DelegationLink => ({
  delegationId: delegation.id,
  parentThreadId: delegation.parentThreadId,
  childThreadId: delegation.childThreadId,
  status,
  starting: delegation.starting,
  title: delegation.title,
  role: delegation.role,
  providerId: delegation.modelSelection.providerId,
  model: delegation.modelSelection.model,
});
