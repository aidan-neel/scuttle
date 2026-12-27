import type { Agent, AgentDelegation, DelegationLink, ThreadRuntime } from "@scuttle/contracts";
import { memoByRefs } from "@/lib/refMemo.ts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";

type CrewSource = Pick<AgentDelegation, "key" | "title">;

export const crewKeyLabel = (source: CrewSource | Pick<DelegationLink, "key" | "title">): string =>
  source.key?.trim() || source.title.trim() || "Thread";

export const formatLocation = (runtime: ThreadRuntime): string =>
  runtime === "worktree" ? "Worktree" : "Local";

export const findParentAgent = (
  agents: ReadonlyArray<Agent>,
  input: { readonly agentId?: string | undefined; readonly parentThreadId?: string | undefined },
): Agent | undefined =>
  agents.find((agent) => agent.id === input.agentId) ??
  agents.find((agent) => agent.primaryThreadId === input.parentThreadId);

type AgentWork = Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>;

// Delegation links load with the sidebar; agent work only after an agent page has been opened.
export const mapWorkerParents = memoByRefs(
  (
    agents: ReadonlyArray<Agent>,
    links: ReadonlyArray<DelegationLink>,
    work: AgentWork,
  ): ReadonlyMap<string, Agent> => {
    const parents = new Map<string, Agent>();
    for (const link of links) {
      const parent = findParentAgent(agents, { parentThreadId: link.parentThreadId });
      if (parent !== undefined) parents.set(link.childThreadId, parent);
    }
    for (const agent of agents) {
      for (const delegation of work[agent.id]?.delegations ?? []) {
        parents.set(delegation.childThreadId, agent);
      }
    }
    return parents;
  },
);

const delegationsByChild = memoByRefs(
  (
    byThread: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>,
    work: AgentWork,
  ): ReadonlyMap<string, AgentDelegation> => {
    const index = new Map<string, AgentDelegation>();
    const add = (list: ReadonlyArray<AgentDelegation>) => {
      for (const delegation of list) {
        if (!index.has(delegation.childThreadId)) index.set(delegation.childThreadId, delegation);
      }
    };
    for (const list of Object.values(byThread)) add(list);
    for (const entry of Object.values(work)) add(entry.delegations);

    return index;
  },
);

export const findDelegationForThread = (
  threadId: string,
  byThread: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>,
  work: AgentWork,
): AgentDelegation | undefined => delegationsByChild(byThread, work).get(threadId);

export const memberSeparator = (index: number, total: number): string => {
  if (index === 0) return "";
  return index === total - 1 ? " and " : ", ";
};

const BRIEF_COLLAPSE_LINES = 3;
const BRIEF_COLLAPSE_CHARS = 280;

export const briefNeedsCollapse = (brief: string): boolean =>
  brief.split("\n").length > BRIEF_COLLAPSE_LINES || brief.length > BRIEF_COLLAPSE_CHARS;

export const workerSpendLabel = (costUsd: number | undefined): string | null =>
  costUsd !== undefined && Number.isFinite(costUsd) && costUsd > 0 ? formatUsd(costUsd) : null;
