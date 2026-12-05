import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ThreadRuntime,
  ThreadTurn,
} from "@scuttle/contracts";
import { formatUsd } from "./agentCost.ts";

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

// Delegation links load with the sidebar; agent work only after an agent page has been opened.
export const mapWorkerParents = (
  agents: ReadonlyArray<Agent>,
  links: ReadonlyArray<DelegationLink>,
  work: Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>,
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
};

export const findDelegationForThread = (
  threadId: string,
  byThread: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>,
  work: Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>,
): AgentDelegation | undefined => {
  for (const list of Object.values(byThread)) {
    const hit = list.find((d) => d.childThreadId === threadId);
    if (hit !== undefined) return hit;
  }
  for (const entry of Object.values(work)) {
    const hit = entry.delegations.find((d) => d.childThreadId === threadId);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

const parseMs = (iso: string | undefined): number | null => {
  if (iso === undefined) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

export const groupDelegationsByTurn = (
  turns: ReadonlyArray<Pick<ThreadTurn, "id" | "startedAt">>,
  delegations: ReadonlyArray<AgentDelegation>,
): ReadonlyMap<string, ReadonlyArray<AgentDelegation>> => {
  const out = new Map<string, Array<AgentDelegation>>();
  if (turns.length === 0) return out;
  const starts = turns.map((turn) => parseMs(turn.startedAt) ?? Number.NEGATIVE_INFINITY);
  for (const delegation of delegations) {
    const created = parseMs(delegation.createdAt) ?? Number.POSITIVE_INFINITY;
    let index = 0;
    for (let i = 0; i < starts.length; i += 1) {
      if ((starts[i] ?? 0) <= created) index = i;
    }
    const turnId = turns[index]?.id;
    if (turnId === undefined) continue;
    const bucket = out.get(turnId);
    if (bucket === undefined) out.set(turnId, [delegation]);
    else bucket.push(delegation);
  }
  return out;
};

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

/**
 * The turn whose reply wears the Lead's gutter face: its latest words, never a turn still landing
 * empty. While the live tail speaks for the Lead, the tail wears it and no turn does.
 */
export const leadAvatarTurnId = (
  turns: ReadonlyArray<Pick<ThreadTurn, "id" | "assistantMessage">>,
  tailHasLead: boolean,
): string | undefined => {
  if (tailHasLead) return undefined;
  const replied = turns.findLast((turn) => turn.assistantMessage.trim().length > 0);
  return (replied ?? turns.at(-1))?.id;
};
