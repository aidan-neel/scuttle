import type {
  Agent,
  AgentDelegation,
  AgentDelegationStatus,
  DelegationLink,
  ProviderSnapshot,
  Thread,
} from "@scuttle/contracts";
import { isActiveDelegationStatus } from "@scuttle/contracts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { formatUsd } from "@/components/settings/usage/usageFormat.ts";

export const modelLabel = (providers: ReadonlyArray<ProviderSnapshot>, slug: string): string => {
  for (const provider of providers) {
    const found = provider.models.find((m) => m.slug === slug);
    if (found !== undefined) return found.name;
  }
  return slug;
};

export interface AgentWorker {
  readonly threadId: string;
  readonly queue?: AgentDelegation["queue"];
  readonly remote?: AgentDelegation["remote"];
  readonly key: string | null;
  readonly title: string;
  readonly status: AgentDelegationStatus;
  readonly model: string;
  readonly modelLabel: string;
  readonly costUsd: number;
}

export const WORKER_STATUS_LABEL: Record<AgentDelegationStatus, string> = {
  queued: "Queued",
  running: "Running",
  waiting_parent: "Waiting",
  needs_review: "Review",
  completed: "Done",
  failed: "Failed",
  canceled: "Stopped",
};

export const formatWorkerCost = (costUsd: number): string =>
  costUsd > 0 ? formatUsd(costUsd) : "—";

export const isWorkerActive = (worker: Pick<AgentWorker, "status">): boolean =>
  isActiveDelegationStatus(worker.status);

interface WorkerSources {
  readonly links: ReadonlyArray<DelegationLink>;
  readonly threads: ReadonlyArray<Pick<Thread, "id" | "costUsd">>;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}

type DelegationsByKey = Readonly<Record<string, ReadonlyArray<AgentDelegation>>>;

const collectWorkers = (
  parentThreadId: string,
  delegations: ReadonlyArray<AgentDelegation>,
  { links, threads, providers }: WorkerSources,
): ReadonlyArray<AgentWorker> => {
  const costByThread = new Map(threads.map((thread) => [thread.id, thread.costUsd ?? 0]));
  const byThread = new Map<string, AgentWorker>();
  const add = (
    source: Pick<DelegationLink, "childThreadId" | "key" | "title" | "status" | "queue" | "remote">,
    model: string,
  ) => {
    if (byThread.has(source.childThreadId)) return;
    byThread.set(source.childThreadId, {
      threadId: source.childThreadId,
      ...(source.remote ? { remote: source.remote } : {}),
      key: source.key?.trim() || null,
      title: source.title.trim() || "Worker",
      status: source.status,
      queue: source.queue,
      model,
      modelLabel: modelLabel(providers, model),
      costUsd: costByThread.get(source.childThreadId) ?? 0,
    });
  };

  for (const link of links) {
    if (link.parentThreadId === parentThreadId) add(link, link.model);
  }
  for (const delegation of delegations) add(delegation, delegation.modelSelection.model);

  const workers = [...byThread.values()];

  return [...workers.filter(isWorkerActive), ...workers.filter((w) => !isWorkerActive(w))];
};

export const collectAgentWorkers = (
  agent: Pick<Agent, "id" | "primaryThreadId">,
  sources: WorkerSources & {
    readonly work: Readonly<
      Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>
    >;
  },
): ReadonlyArray<AgentWorker> =>
  collectWorkers(agent.primaryThreadId, sources.work[agent.id]?.delegations ?? [], sources);

export const collectThreadWorkers = (
  threadId: string,
  sources: WorkerSources & { readonly threadDelegations: DelegationsByKey },
): ReadonlyArray<AgentWorker> =>
  collectWorkers(threadId, sources.threadDelegations[threadId] ?? [], sources);

export const countWorkersByParent = (
  links: ReadonlyArray<Pick<DelegationLink, "parentThreadId" | "childThreadId">>,
  threadDelegations: DelegationsByKey,
): ReadonlyMap<string, number> => {
  const children = new Map<string, Set<string>>();
  const add = (parentThreadId: string, childThreadId: string) => {
    const set = children.get(parentThreadId) ?? new Set<string>();
    set.add(childThreadId);
    children.set(parentThreadId, set);
  };

  for (const link of links) add(link.parentThreadId, link.childThreadId);
  for (const [parentThreadId, delegations] of Object.entries(threadDelegations)) {
    for (const delegation of delegations) add(parentThreadId, delegation.childThreadId);
  }

  return new Map([...children].map(([parentThreadId, set]) => [parentThreadId, set.size]));
};

export function useAgentWorkers(
  agent: Pick<Agent, "id" | "primaryThreadId">,
): ReadonlyArray<AgentWorker> {
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const work = useWorkspaceSelector((s) => s.agentWork);
  const threads = useWorkspaceSelector((s) => s.threads);
  const providers = useWorkspaceSelector((s) => s.providers);
  return collectAgentWorkers(agent, { links, work, threads, providers });
}

export function useThreadWorkers(threadId: string): ReadonlyArray<AgentWorker> {
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const threads = useWorkspaceSelector((s) => s.threads);
  const providers = useWorkspaceSelector((s) => s.providers);
  return collectThreadWorkers(threadId, { links, threadDelegations, threads, providers });
}
