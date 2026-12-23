import type {
  Agent,
  AgentDelegation,
  DelegationLink,
  ProviderKind,
  ProviderSnapshot,
  Thread,
} from "@scuttle/contracts";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";
import { isAgentThread } from "@/lib/agentState.ts";
import { modelLabel } from "@/lib/modelName.ts";
import { formatLocation } from "./crewModel.ts";
import { type WorkerLook, workerLook } from "./workerLook.ts";

interface CostEntry {
  readonly id: string;
  readonly label: string;
  readonly costUsd: number;
}

export interface ThreadCost extends CostEntry {
  readonly look: WorkerLook;
  /** Unset for the thread the popover is already open on. */
  readonly threadId?: Thread["id"] | undefined;
}

export interface ModelCost extends CostEntry {
  readonly subtitle: string;
  readonly providerKind: ProviderKind;
}

export interface AgentCost {
  readonly totalUsd: number;
  readonly totalLabel: string;
  readonly threadCount: number;
  readonly byThread: ReadonlyArray<ThreadCost>;
  readonly byModel: ReadonlyArray<ModelCost>;
}

export { formatUsd };

const modelEntries = (
  threads: ReadonlyArray<Thread>,
  providers: ReadonlyArray<ProviderSnapshot>,
): ReadonlyArray<ModelCost> => {
  const buckets = new Map<string, Omit<ModelCost, "id">>();
  for (const t of threads) {
    const key = `${t.modelSelection.providerKind}:${t.modelSelection.model}:${t.runtime}`;
    const bucket = buckets.get(key) ?? {
      label: modelLabel(providers, t.modelSelection.model),
      subtitle: formatLocation(t.runtime),
      providerKind: t.modelSelection.providerKind,
      costUsd: 0,
    };
    buckets.set(key, { ...bucket, costUsd: bucket.costUsd + (t.costUsd ?? 0) });
  }
  return [...buckets]
    .toSorted(([, a], [, b]) => b.costUsd - a.costUsd)
    .map(([id, item]) => ({ id, ...item }));
};

type DelegationEdge = Pick<DelegationLink, "parentThreadId" | "childThreadId" | "key">;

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
  const lead = agents.find((agent) => agent.primaryThreadId === primaryThread.id);
  const keys = new Map(
    [...links, ...delegations].map((edge) => [edge.childThreadId, edge.key] as const),
  );

  return {
    totalUsd,
    totalLabel: pending ? "Pending" : formatUsd(totalUsd),
    threadCount: related.length,
    byThread: related.map((t) => ({
      id: t.id,
      label: t.id === primaryThread.id ? "This thread" : t.title,
      costUsd: t.costUsd ?? 0,
      look: workerLook(
        { key: keys.get(t.id), childThreadId: t.id },
        t.id === primaryThread.id ? lead : undefined,
        lead,
      ),
      threadId: t.id === primaryThread.id ? undefined : t.id,
    })),
    byModel: modelEntries(related, providers),
  };
};
