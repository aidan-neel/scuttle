import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ThreadRuntime,
  ThreadTurn,
} from "@scuttle/contracts";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { formatElapsedSeconds } from "@/lib/format.ts";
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

type CrewLineVerb = "started" | "finished" | "failed" | "canceled";

interface CrewLifecycleLine {
  readonly id: string;
  readonly members: ReadonlyArray<{ readonly threadId: string; readonly label: string }>;
  readonly verb: CrewLineVerb;
  readonly workedMs: number | null;
  readonly failedCount: number;
  readonly canceledCount: number;
}

const parseMs = (iso: string | undefined): number | null => {
  if (iso === undefined) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

const terminalVerb = (group: ReadonlyArray<AgentDelegation>): CrewLineVerb => {
  if (group.every((d) => d.status === "failed")) return "failed";
  if (group.every((d) => d.status === "canceled")) return "canceled";
  return "finished";
};

const countStatus = (
  group: ReadonlyArray<AgentDelegation>,
  status: AgentDelegation["status"],
): number => group.filter((d) => d.status === status).length;

const workedSpan = (group: ReadonlyArray<AgentDelegation>): number | null => {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const d of group) {
    const created = parseMs(d.createdAt);
    const completed = parseMs(d.completedAt);
    if (created === null || completed === null) continue;
    start = Math.min(start, created);
    end = Math.max(end, completed);
  }
  return Number.isFinite(start) && end >= start ? end - start : null;
};

const toMembers = (group: ReadonlyArray<AgentDelegation>) =>
  group.map((d) => ({ threadId: d.childThreadId, label: crewKeyLabel(d) }));

export const buildCrewLifecycleLines = (
  delegations: ReadonlyArray<AgentDelegation>,
): ReadonlyArray<CrewLifecycleLine> => {
  const sorted = [...delegations].sort(
    (a, b) => (parseMs(a.createdAt) ?? 0) - (parseMs(b.createdAt) ?? 0),
  );
  const lines: Array<CrewLifecycleLine> = [];
  const terminal = sorted.filter((d) => !isDelegationActive(d));
  if (terminal.length > 0) {
    const verb = terminalVerb(terminal);
    lines.push({
      id: `done:${terminal[0]?.id ?? ""}`,
      members: toMembers(terminal),
      verb,
      workedMs: workedSpan(terminal),
      failedCount: verb === "finished" ? countStatus(terminal, "failed") : 0,
      canceledCount: verb === "finished" ? countStatus(terminal, "canceled") : 0,
    });
  }
  const active = sorted.filter(isDelegationActive);
  if (active.length > 0) {
    lines.push({
      id: `started:${active[0]?.id ?? ""}`,
      members: toMembers(active),
      verb: "started",
      workedMs: null,
      failedCount: 0,
      canceledCount: 0,
    });
  }
  return lines;
};

export const describeCrewLine = (line: CrewLifecycleLine): string => {
  const parts: Array<string> = [line.verb];
  if (line.workedMs !== null) parts.push(`worked for ${formatElapsedSeconds(line.workedMs)}`);
  if (line.failedCount > 0) parts.push(`${line.failedCount} failed`);
  if (line.canceledCount > 0) parts.push(`${line.canceledCount} canceled`);
  return parts.join(" · ");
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

export const crewBotNames = (
  delegations: ReadonlyArray<Pick<AgentDelegation, "childThreadId">>,
  agents: ReadonlyArray<Pick<Agent, "name" | "primaryThreadId">>,
): ReadonlyArray<{ readonly name: string; readonly threadId: string }> =>
  delegations.flatMap((delegation) => {
    const bot = agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
    return bot === undefined ? [] : [{ name: bot.name, threadId: delegation.childThreadId }];
  });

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
