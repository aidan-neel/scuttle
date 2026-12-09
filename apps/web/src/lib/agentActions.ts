import { omitUndefined } from "@scuttle/shared/object";
import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDetail,
  AgentIssue,
  AgentIssueActivity,
  AgentMemory,
  AssignAgentIssueInput,
  AssignAgentIssueResult,
  CreateAgentInput,
  CreateIssueCommentInput,
  CreateIssueInput,
  CreateMemoryInput,
  DelegateAgentTaskInput,
  PromoteThreadToAgentInput,
  PromoteThreadToAgentResult,
  SendTurnInput,
  ServerPushEvent,
  SetupAgentStartInput,
  ThreadTurn,
  TriggerCheckInInput,
  UpdateAgentInput,
  UpdateIssueInput,
  UpdateMemoryInput,
} from "@scuttle/contracts";
import type {
  AgentDelegationId,
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  ThreadId,
} from "@scuttle/shared/ids";
import type { Patch } from "./optimisticOverlay.ts";

export interface AgentActions {
  readonly loadAgentDetail: (agentId: AgentId) => Promise<AgentDetail>;
  readonly createAgent: (input: CreateAgentInput) => Promise<Agent>;
  readonly promoteThreadToAgent: (
    threadId: ThreadId,
    input: PromoteThreadToAgentInput,
  ) => Promise<PromoteThreadToAgentResult>;
  readonly updateAgent: (agentId: AgentId, input: UpdateAgentInput) => Promise<Agent>;
  readonly deleteAgent: (agentId: AgentId) => Promise<void>;
  readonly sendAgentTurn: (agentId: AgentId, input: SendTurnInput) => Promise<ThreadTurn>;
  readonly startAgentSetup: (agentId: AgentId, input?: SetupAgentStartInput) => Promise<ThreadTurn>;
  readonly createMemory: (agentId: AgentId, input: CreateMemoryInput) => Promise<AgentMemory>;
  readonly updateMemory: (
    agentId: AgentId,
    memoryId: AgentMemoryId,
    input: UpdateMemoryInput,
  ) => Promise<AgentMemory>;
  readonly deleteMemory: (agentId: AgentId, memoryId: AgentMemoryId) => Promise<void>;
  readonly searchMemories: (agentId: AgentId, query: string) => Promise<ReadonlyArray<AgentMemory>>;
  readonly createIssue: (agentId: AgentId, input: CreateIssueInput) => Promise<AgentIssue>;
  readonly updateIssue: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: UpdateIssueInput,
  ) => Promise<AgentIssue>;
  readonly deleteIssue: (agentId: AgentId, issueId: AgentIssueId) => Promise<void>;
  readonly loadIssueActivities: (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) => Promise<ReadonlyArray<AgentIssueActivity>>;
  readonly createIssueComment: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: CreateIssueCommentInput,
  ) => Promise<AgentIssueActivity>;
  readonly syncForgeIssues: (agentId: AgentId) => Promise<ReadonlyArray<AgentIssue>>;
  readonly assignIssue: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input?: AssignAgentIssueInput,
  ) => Promise<AssignAgentIssueResult>;
  readonly delegateTask: (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
  ) => Promise<AgentDelegation>;
  readonly cancelDelegation: (
    agentId: AgentId,
    delegationId: AgentDelegationId,
  ) => Promise<AgentDelegation>;
  readonly runCheckIn: (agentId: AgentId, input?: TriggerCheckInInput) => Promise<AgentCheckIn>;
}

/** What a bot update changes, ahead of the server's answer: model, runtime, pin, and profile. */
const agentPatch = (input: UpdateAgentInput): Patch<Agent> => ({
  ...omitUndefined({
    name: input.name,
    avatar: input.avatar,
    purpose: input.purpose,
    runtime: input.runtime,
    modelSelection: input.modelSelection,
    modelStack: input.modelStack,
    instructionsMd: input.instructionsMd,
    pinned: input.pinned,
    needsAttention: input.needsAttention,
  }),
  ...(input.checkInIntervalMinutes === undefined
    ? {}
    : { checkInIntervalMinutes: input.checkInIntervalMinutes ?? undefined }),
});

interface AgentActionSinks {
  readonly getIssues: () => ReadonlyArray<AgentIssue>;
  readonly writeAgent: (
    agentId: AgentId,
    patch: Patch<Agent>,
    run: () => Promise<Agent>,
  ) => Promise<Agent>;
  readonly onEvent: (event: ServerPushEvent) => void;
  readonly onDetail: (detail: AgentDetail) => void;
  readonly onIssueActivities: (
    issueId: AgentIssueId,
    activities: ReadonlyArray<AgentIssueActivity>,
  ) => void;
}

export const createAgentActions = (
  api: () => ScuttleApiClient,
  { getIssues, writeAgent, onEvent, onDetail, onIssueActivities }: AgentActionSinks,
): AgentActions => {
  const upsertAgent = (agent: Agent) => {
    onEvent({ kind: "agent.upserted", agent });
    return agent;
  };
  const upsertTurn = (turn: ThreadTurn) => {
    onEvent({ kind: "turn.upserted", turn });
    return turn;
  };
  const upsertMemory = (memory: AgentMemory) => {
    onEvent({ kind: "agent.memory.upserted", memory });
    return memory;
  };
  const upsertIssue = (issue: AgentIssue) => {
    onEvent({ kind: "agent.issue.upserted", issue });
    return issue;
  };
  const upsertDelegation = (delegation: AgentDelegation) => {
    onEvent({ kind: "agent.delegation.upserted", delegation });
    return delegation;
  };

  return {
    loadAgentDetail: async (agentId) => {
      const detail = await api().getAgentDetail(agentId);
      onDetail(detail);
      return detail;
    },
    createAgent: async (input) => upsertAgent(await api().createAgent(input)),
    promoteThreadToAgent: async (threadId, input) => {
      const result = await api().promoteThreadToAgent(threadId, input);
      for (const memory of result.seededMemories) upsertMemory(memory);
      upsertAgent(result.agent);
      return result;
    },
    updateAgent: async (agentId, input) =>
      upsertAgent(
        await writeAgent(agentId, agentPatch(input), () => api().updateAgent(agentId, input)),
      ),
    deleteAgent: async (agentId) => {
      await api().deleteAgent(agentId);
      onEvent({ kind: "agent.deleted", agentId });
    },
    sendAgentTurn: async (agentId, input) => upsertTurn(await api().sendAgentTurn(agentId, input)),
    startAgentSetup: async (agentId, input) =>
      upsertTurn(await api().startAgentSetup(agentId, input)),
    createMemory: async (agentId, input) =>
      upsertMemory(await api().createAgentMemory(agentId, input)),
    updateMemory: async (agentId, memoryId, input) =>
      upsertMemory(await api().updateAgentMemory(agentId, memoryId, input)),
    deleteMemory: async (agentId, memoryId) => {
      await api().deleteAgentMemory(agentId, memoryId);
      onEvent({ kind: "agent.memory.deleted", agentId, memoryId });
    },
    searchMemories: async (agentId, query) => {
      const memories = await api().listAgentMemories(agentId, query);
      for (const memory of memories) upsertMemory(memory);
      return memories;
    },
    createIssue: async (agentId, input) =>
      upsertIssue(await api().createAgentIssue(agentId, input)),
    updateIssue: async (agentId, issueId, input) => {
      const findIssue = () => getIssues().find((candidate) => candidate.id === issueId);
      const previous = findIssue();
      let optimistic: AgentIssue | undefined;
      if (previous !== undefined) {
        const { dueDate: previousDue, ...rest } = previous;
        optimistic = upsertIssue({
          ...rest,
          ...omitUndefined({
            title: input.title,
            description: input.description,
            state: input.state,
            priority: input.priority,
            assignee: input.assignee,
            labels: input.labels,
            dueDate: input.dueDate === null ? undefined : (input.dueDate ?? previousDue),
          }),
          updatedAt: new Date().toISOString(),
        });
      }
      try {
        return upsertIssue(await api().updateAgentIssue(agentId, issueId, input));
      } catch (error) {
        if (previous !== undefined && findIssue() === optimistic) upsertIssue(previous);
        throw error;
      }
    },
    deleteIssue: async (agentId, issueId) => {
      await api().deleteAgentIssue(agentId, issueId);
      onEvent({ kind: "agent.issue.deleted", agentId, issueId });
    },
    loadIssueActivities: async (agentId, issueId) => {
      const activities = await api().listIssueActivities(agentId, issueId);
      onIssueActivities(issueId, activities);
      return activities;
    },
    createIssueComment: async (agentId, issueId, input) => {
      const activity = await api().createIssueComment(agentId, issueId, input);
      onEvent({ kind: "agent.issue.activity.created", activity });
      return activity;
    },
    syncForgeIssues: async (agentId) => {
      const issues = await api().syncAgentIssues(agentId);
      for (const issue of issues) upsertIssue(issue);
      return issues;
    },
    assignIssue: async (agentId, issueId, input) => {
      const result = await api().assignAgentIssue(agentId, issueId, input);
      upsertIssue(result.issue);
      if (result.mode === "pr") upsertDelegation(result.delegation);
      else upsertTurn(result.turn);
      return result;
    },
    delegateTask: async (agentId, input) =>
      upsertDelegation(await api().delegateAgentTask(agentId, input)),
    cancelDelegation: async (agentId, delegationId) =>
      upsertDelegation(await api().cancelAgentDelegation(agentId, delegationId)),
    runCheckIn: async (agentId, input) => {
      const checkIn = await api().triggerAgentCheckIn(agentId, input);
      onEvent({ kind: "agent.checkin.created", checkIn });
      return checkIn;
    },
  };
};
