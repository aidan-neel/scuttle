import type {
  Agent,
  AgentDelegation,
  AgentDelegationStatus,
  DelegationLink,
} from "@scuttle/contracts";
import { isActiveDelegationStatus } from "@scuttle/contracts";

export interface SidebarWorker {
  readonly threadId: string;
  readonly key: string | null;
  readonly title: string;
  readonly status: AgentDelegationStatus;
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

export const WORKER_PREVIEW_LIMIT = 5;

type WorkerSource = Pick<
  DelegationLink | AgentDelegation,
  "childThreadId" | "key" | "title" | "status"
>;

const toWorker = (source: WorkerSource): SidebarWorker => ({
  threadId: source.childThreadId,
  key: source.key?.trim() || null,
  title: source.title.trim() || "Worker",
  status: source.status,
});

export const isWorkerActive = (worker: SidebarWorker): boolean =>
  isActiveDelegationStatus(worker.status);

export const collectAgentWorkers = (
  agent: Pick<Agent, "id" | "primaryThreadId">,
  links: ReadonlyArray<DelegationLink>,
  work: Readonly<Record<string, { readonly delegations: ReadonlyArray<AgentDelegation> }>>,
): ReadonlyArray<SidebarWorker> => {
  const byThread = new Map<string, SidebarWorker>();
  for (const link of links) {
    if (link.parentThreadId === agent.primaryThreadId && !byThread.has(link.childThreadId)) {
      byThread.set(link.childThreadId, toWorker(link));
    }
  }
  for (const delegation of work[agent.id]?.delegations ?? []) {
    if (!byThread.has(delegation.childThreadId)) {
      byThread.set(delegation.childThreadId, toWorker(delegation));
    }
  }
  const workers = [...byThread.values()];
  return [...workers.filter(isWorkerActive), ...workers.filter((w) => !isWorkerActive(w))];
};

export const isWorkerListExpanded = (
  override: boolean | undefined,
  workers: ReadonlyArray<SidebarWorker>,
  currentThreadId: string | null,
): boolean => override ?? workers.some((w) => isWorkerActive(w) || w.threadId === currentThreadId);

export const visibleWorkerCount = (
  workers: ReadonlyArray<SidebarWorker>,
  showAll: boolean,
  currentThreadId: string | null,
): number => {
  if (showAll) return workers.length;
  const currentIndex = workers.findIndex((w) => w.threadId === currentThreadId);
  const activeCount = workers.filter(isWorkerActive).length;
  return Math.min(workers.length, Math.max(WORKER_PREVIEW_LIMIT, activeCount, currentIndex + 1));
};
