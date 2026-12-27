import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { CrewRow } from "./CrewRow.tsx";
import type { CrewAsks } from "./CrewRowWorkers.tsx";

/** The workers a thread started that are queued, running or waiting, oldest first. */
export const activeCrew = (
  threadId: string,
  delegations: ReadonlyArray<AgentDelegation>,
): ReadonlyArray<AgentDelegation> =>
  delegations
    .filter(
      (delegation) => delegation.parentThreadId === threadId && isDelegationActive(delegation),
    )
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

/**
 * Whether the thread's latest worker to settle was stopped. Any other end wakes the lead, whose new
 * turn takes the place the crew row leaves.
 */
export const lastWorkerStopped = (
  threadId: string,
  delegations: ReadonlyArray<AgentDelegation>,
): boolean => {
  const settled = delegations.filter(
    (delegation) => delegation.parentThreadId === threadId && !isDelegationActive(delegation),
  );
  const last = settled
    .toSorted((a, b) => (a.completedAt ?? "").localeCompare(b.completedAt ?? ""))
    .at(-1);
  return last?.status === "canceled";
};

/** The conversation's one crew row, or null once no worker is active: the lead reports the rest. */
export const crewRowFor = ({
  threadId,
  turns,
  delegations,
  crew,
}: {
  readonly threadId: string;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status">>;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly crew: CrewAsks;
}): ReactNode => {
  const active = activeCrew(threadId, delegations);
  if (active.length === 0) return null;

  // Read off the turns on screen, not the thread's status: the two settle in separate commits, and
  // a hidden turn runs without a work row.
  const leadWorking = turns.some((turn) => turn.status === "running");
  return <CrewRow delegations={active} crew={crew} leadWorking={leadWorking} />;
};
