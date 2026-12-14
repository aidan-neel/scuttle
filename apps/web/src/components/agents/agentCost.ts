import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ProviderSnapshot,
  Thread,
} from "@scuttle/contracts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";
import { isAgentThread } from "@/lib/agentState.ts";
import { formatLocation } from "./crewModel.ts";

const PALETTE = [
  "#60a5fa",
  "#fb923c",
  "#4ade80",
  "#f59e0b",
  "#c084fc",
  "#38bdf8",
  "#2dd4bf",
  "#f472b6",
  "#a78bfa",
  "#f87171",
  "#34d399",
  "#a3e635",
] as const;

interface CostEntry {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly costUsd: number;
  readonly color: string;
  readonly threadId?: Thread["id"] | undefined;
}

export interface AgentCost {
  readonly totalUsd: number;
  readonly totalLabel: string;
  readonly threadCount: number;
  readonly byThread: ReadonlyArray<CostEntry>;
  readonly byModel: ReadonlyArray<CostEntry>;
}

export { formatUsd };

const colorAt = (index: number): string => PALETTE[index % PALETTE.length] ?? "#60a5fa";

export const modelLabel = (providers: ReadonlyArray<ProviderSnapshot>, slug: string): string => {
  for (const provider of providers) {
    const found = provider.models.find((m) => m.slug === slug);
    if (found !== undefined) return found.name;
  }
  return slug;
};

const modelEntries = (
  threads: ReadonlyArray<Thread>,
  providers: ReadonlyArray<ProviderSnapshot>,
): ReadonlyArray<CostEntry> => {
  const buckets = new Map<string, { label: string; subtitle: string; costUsd: number }>();
  for (const t of threads) {
    const key = `${t.modelSelection.providerKind}:${t.modelSelection.model}:${t.runtime}`;
    const bucket = buckets.get(key) ?? {
      label: modelLabel(providers, t.modelSelection.model),
      subtitle: formatLocation(t.runtime),
      costUsd: 0,
    };
    buckets.set(key, { ...bucket, costUsd: bucket.costUsd + (t.costUsd ?? 0) });
  }
  return [...buckets]
    .toSorted(([, a], [, b]) => b.costUsd - a.costUsd)
    .map(([id, item], index) => ({ id, ...item, color: colorAt(index) }));
};

type DelegationEdge = Pick<DelegationLink, "parentThreadId" | "childThreadId">;

const crewThreadIds = (
  primaryThreadId: Thread["id"],
  delegations: ReadonlyArray<AgentDelegation>,
  links: ReadonlyArray<DelegationEdge>,
  agents: ReadonlyArray<Agent>,
): ReadonlySet<string> => {
  const children = new Map<string, Array<string>>();
  for (const edge of links) {
    children.set(edge.parentThreadId, [
      ...(children.get(edge.parentThreadId) ?? []),
      edge.childThreadId,
    ]);
  }

  const seen = new Set<string>([primaryThreadId]);
  const queue = [
    ...(children.get(primaryThreadId) ?? []),
    ...delegations.map((d) => d.childThreadId),
  ];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next) || isAgentThread(agents, next)) continue;
    seen.add(next);
    queue.push(...(children.get(next) ?? []));
  }

  return seen;
};

export const summarizeAgentCost = (input: {
  readonly primaryThread: Thread;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly links: ReadonlyArray<DelegationEdge>;
  readonly agents: ReadonlyArray<Agent>;
  readonly threads: ReadonlyArray<Thread>;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}): AgentCost => {
  const { primaryThread, delegations, links, agents, threads, providers } = input;
  const crewIds = crewThreadIds(primaryThread.id, delegations, links, agents);
  const related: ReadonlyArray<Thread> = [
    primaryThread,
    ...threads
      .filter((t) => t.id !== primaryThread.id && crewIds.has(t.id))
      .toSorted(
        (a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0) || b.updatedAt.localeCompare(a.updatedAt),
      ),
  ];
  const totalUsd = related.reduce((sum, t) => sum + (t.costUsd ?? 0), 0);
  // Cost arrives when a turn settles, so a first run in flight has spent money it cannot show yet.
  const pending = totalUsd === 0 && related.some((t) => t.status.kind === "running");
  return {
    totalUsd,
    totalLabel: pending ? "Pending" : formatUsd(totalUsd),
    threadCount: related.length,
    byThread: related.map((t, index) => ({
      id: t.id,
      label: t.id === primaryThread.id ? "This thread" : t.title,
      costUsd: t.costUsd ?? 0,
      color: colorAt(index),
      threadId: t.id === primaryThread.id ? undefined : t.id,
    })),
    byModel: modelEntries(related, providers),
  };
};
