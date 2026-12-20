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

export const countActiveDelegations = (
  agent: Agent,
  loadedDelegations?: ReadonlyArray<AgentDelegation>,
): number => {
  if (loadedDelegations !== undefined) {
    let count = 0;
    for (const delegation of loadedDelegations) {
      if (delegation.status !== "queued" && isDelegationActive(delegation)) count += 1;
    }
    return count;
  }
  return agent.activeDelegationCount ?? 0;
};

type WorkerRef = Pick<
  DelegationLink,
  "parentThreadId" | "childThreadId" | "status" | "key" | "title"
>;

export const findWorkersNeedingYou = (
  agent: Pick<Agent, "primaryThreadId">,
  workers: ReadonlyArray<WorkerRef>,
  threadsById: ReadonlyMap<string, Pick<Thread, "status">>,
): ReadonlyArray<WorkerRef> => {
  const own = workers.filter((worker) => worker.parentThreadId === agent.primaryThreadId);
  const byChild = new Map(own.map((worker) => [worker.childThreadId, worker]));

  return [...byChild.values()].filter(
    (worker) =>
      isDelegationActive(worker) &&
      threadsById.get(worker.childThreadId)?.status.kind === "needs-input",
  );
};

export const resolveAgentActivityStatus = (
  agent: Agent,
  primaryThread: Thread | undefined,
  loadedDelegations?: ReadonlyArray<AgentDelegation>,
  workersNeedingYou = 0,
): AgentActivityStatus => {
  const activeDelegations = countActiveDelegations(agent, loadedDelegations);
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
