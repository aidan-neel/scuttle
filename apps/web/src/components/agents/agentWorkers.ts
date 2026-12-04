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
import { formatUsd, modelLabel } from "./agentCost.ts";

export interface AgentWorker {
  readonly threadId: string;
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
  readonly work: Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>;
  readonly threads: ReadonlyArray<Pick<Thread, "id" | "costUsd">>;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}

export const collectAgentWorkers = (
  agent: Pick<Agent, "id" | "primaryThreadId">,
  { links, work, threads, providers }: WorkerSources,
): ReadonlyArray<AgentWorker> => {
  const costByThread = new Map(threads.map((thread) => [thread.id, thread.costUsd ?? 0]));
  const byThread = new Map<string, AgentWorker>();
  const add = (
    source: Pick<DelegationLink, "childThreadId" | "key" | "title" | "status">,
    model: string,
  ) => {
    if (byThread.has(source.childThreadId)) return;
    byThread.set(source.childThreadId, {
      threadId: source.childThreadId,
      key: source.key?.trim() || null,
      title: source.title.trim() || "Worker",
      status: source.status,
      model,
      modelLabel: modelLabel(providers, model),
      costUsd: costByThread.get(source.childThreadId) ?? 0,
    });
  };
  for (const link of links) {
    if (link.parentThreadId === agent.primaryThreadId) add(link, link.model);
  }
  for (const delegation of work[agent.id]?.delegations ?? []) {
    add(delegation, delegation.modelSelection.model);
  }
  const workers = [...byThread.values()];
  return [...workers.filter(isWorkerActive), ...workers.filter((w) => !isWorkerActive(w))];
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
