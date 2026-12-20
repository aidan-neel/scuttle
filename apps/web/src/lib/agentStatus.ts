import {
  type Agent,
  type AgentDelegation,
  type DelegationLink,
  isActiveDelegationStatus,
  type Thread,
} from "@scuttle/contracts";

export type AgentActivityStatus =
  | { readonly kind: "needs-input"; readonly needsYou: number }
  | { readonly kind: "working"; readonly activeDelegations: number }
  | { readonly kind: "error" }
  | { readonly kind: "idle" };

export const isDelegationActive = (delegation: Pick<AgentDelegation, "status">): boolean =>
  isActiveDelegationStatus(delegation.status);

export const queuedLabel = (position: number | undefined) =>
  position ? `Queued #${position}` : "Queued";

export const isWorkerWorking = (
  { status, starting }: Pick<AgentDelegation, "status" | "starting">,
  childStatus: Thread["status"]["kind"] | undefined,
  awaitingApproval = false,
): boolean =>
  status === "running" &&
  (childStatus === "running" ||
    (starting && childStatus !== "needs-input" && childStatus !== "error")) &&
  !awaitingApproval;

type WorkerRef = Pick<
  DelegationLink,
  "parentThreadId" | "childThreadId" | "status" | "starting" | "key" | "title"
>;

export const countWorkingWorkers = (
  agent: Pick<Agent, "primaryThreadId">,
  workers: ReadonlyArray<WorkerRef>,
  threadsById: ReadonlyMap<string, Pick<Thread, "status">>,
): number =>
  workers.filter(
    (worker) =>
      worker.parentThreadId === agent.primaryThreadId &&
      isWorkerWorking(worker, threadsById.get(worker.childThreadId)?.status.kind),
  ).length;

export const findWorkersNeedingYou = (
  agent: Pick<Agent, "primaryThreadId">,
  workers: ReadonlyArray<WorkerRef>,
  threadsById: ReadonlyMap<string, Pick<Thread, "status">>,
): ReadonlyArray<WorkerRef> => {
  const own = workers.filter((worker) => worker.parentThreadId === agent.primaryThreadId);
  const byChild = new Map(own.map((worker) => [worker.childThreadId, worker]));

  return [...byChild.values()].filter(
    (worker) =>
      worker.status !== "queued" &&
      isDelegationActive(worker) &&
      threadsById.get(worker.childThreadId)?.status.kind === "needs-input",
  );
};

export const resolveAgentActivityStatus = (
  primaryThread: Thread | undefined,
  activeDelegations = 0,
  workersNeedingYou = 0,
): AgentActivityStatus => {
  const threadKind = primaryThread?.status.kind;
  const needsYou = (threadKind === "needs-input" ? 1 : 0) + workersNeedingYou;

  if (needsYou > 0) {
    return { kind: "needs-input", needsYou };
  }
  if (threadKind === "running" || activeDelegations > 0) {
    return { kind: "working", activeDelegations };
  }
  if (threadKind === "error") {
    return { kind: "error" };
  }
  return { kind: "idle" };
};

export const formatAgentNeedsYouLabel = (needsYou: number): string =>
  needsYou > 1 ? `Needs you · ${needsYou}` : "Needs you";

export const formatAgentWorkingLabel = (activeDelegations: number): string =>
  activeDelegations > 0 ? `Working · ${activeDelegations}` : "Working";
