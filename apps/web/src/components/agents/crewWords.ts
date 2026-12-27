import type { AgentDelegation } from "@scuttle/contracts";
import { joinNames } from "@/lib/livePresence.ts";

const NAMED_MAX = 3;

export interface NamedWorker {
  readonly name: string;
  readonly isBot: boolean;
}

export const workerCount = (count: number): string =>
  count === 1 ? "1 worker" : `${count} workers`;

/** Teammates by name and everyone else by count: `Moss and 2 workers`. */
export const crewWho = (workers: ReadonlyArray<NamedWorker>): string => {
  const names = workers.filter((worker) => worker.isBot).map((worker) => worker.name);
  if (names.length === 0 || names.length > NAMED_MAX) return workerCount(workers.length);

  const others = workers.length - names.length;
  return joinNames(others === 0 ? names : [...names, workerCount(others)]);
};

export const crewStartedAt = (
  delegations: ReadonlyArray<Pick<AgentDelegation, "createdAt">>,
): string | undefined => delegations.map((delegation) => delegation.createdAt).toSorted()[0];
