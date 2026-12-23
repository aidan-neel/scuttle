import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { formatLiveElapsed, joinNames } from "@/lib/livePresence.ts";
import { groupDelegationsByTurn, parseMs } from "./crewModel.ts";

type RoundTurn = Pick<ThreadTurn, "id" | "startedAt">;
type RoundDelegation = Pick<AgentDelegation, "createdAt" | "completedAt" | "status">;

const startOf = (round: ReadonlyArray<RoundDelegation>) =>
  Math.min(...round.map((delegation) => parseMs(delegation.createdAt) ?? Infinity));

/** When the round's last worker finished; an active worker keeps the round open. */
const endOf = (round: ReadonlyArray<RoundDelegation>) =>
  Math.max(
    ...round.map((delegation) =>
      isDelegationActive(delegation) ? Infinity : (parseMs(delegation.completedAt) ?? Infinity),
    ),
  );

const byCreation = (a: RoundDelegation, b: RoundDelegation) =>
  a.createdAt.localeCompare(b.createdAt);

/**
 * The round the conversation's live tail holds: the newest one while it sits under the last turn.
 * A running round always does, so the row never remounts as turns land above it, and a round that
 * just settled stays there as its receipt until a newer turn lands below it.
 */
export const tailRoundKey = (
  rounds: ReadonlyMap<string, ReadonlyArray<RoundDelegation>>,
  lastTurnId: string | undefined,
): string | undefined => {
  const newest = [...rounds.keys()].at(-1);
  return newest !== undefined && newest === lastTurnId ? newest : undefined;
};

/**
 * The crew rows of a conversation: one per round of workers. A round whose workers were still
 * running when the next round started joins it, so the crew never shows two live rows or two
 * clocks. Each round sits after the newest turn that started before the round ended: a prompt sent
 * while workers run moves the live row under it, and the Lead's wake-up turn lands below it. The
 * placement only depends on timestamps, so a row stays put as its workers settle.
 */
export const groupCrewRounds = (
  turns: ReadonlyArray<RoundTurn>,
  delegations: ReadonlyArray<AgentDelegation>,
): ReadonlyMap<string, ReadonlyArray<AgentDelegation>> => {
  const byTurn = groupDelegationsByTurn(turns, delegations);
  const groups = turns.map((turn) => byTurn.get(turn.id)).filter((group) => group !== undefined);
  const rounds: Array<Array<AgentDelegation>> = [];
  let carried: Array<AgentDelegation> = [];
  for (const [index, group] of groups.entries()) {
    const round = [...carried, ...group];
    const next = groups[index + 1];
    if (next !== undefined && endOf(round) > startOf(next)) {
      carried = round;
      continue;
    }
    rounds.push(round);
    carried = [];
  }

  const out = new Map<string, Array<AgentDelegation>>();
  for (const round of rounds) {
    const end = endOf(round);
    const home = turns.findLast((turn) => (parseMs(turn.startedAt) ?? -Infinity) <= end);
    if (home === undefined) continue;
    out.set(home.id, [...(out.get(home.id) ?? []), ...round].toSorted(byCreation));
  }
  return out;
};

const NAMED_MAX = 3;

export interface RoundWorker {
  readonly name: string;
  readonly isBot: boolean;
}

export const workerCount = (count: number): string =>
  count === 1 ? "1 worker" : `${count} workers`;

/** Teammates by name and everyone else by count: `Moss and 2 workers`. */
export const crewWho = (workers: ReadonlyArray<RoundWorker>): string => {
  const names = workers.filter((worker) => worker.isBot).map((worker) => worker.name);
  if (names.length === 0 || names.length > NAMED_MAX) return workerCount(workers.length);

  const others = workers.length - names.length;
  return joinNames(others === 0 ? names : [...names, workerCount(others)]);
};

export const roundStartedAt = (round: ReadonlyArray<RoundDelegation>): string | undefined =>
  round.map((delegation) => delegation.createdAt).toSorted()[0];

const roundSpan = (round: ReadonlyArray<RoundDelegation>): string | null => {
  const start = startOf(round);
  const end = endOf(round);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? formatLiveElapsed(end - start)
    : null;
};

const countOf = (round: ReadonlyArray<RoundDelegation>, status: AgentDelegation["status"]) =>
  round.filter((delegation) => delegation.status === status).length;

/** One line per settled round: who, how it ended, how long it took, then what went wrong. */
export const receiptText = (round: ReadonlyArray<RoundDelegation>, who: string): string => {
  const span = roundSpan(round);
  const failed = countOf(round, "failed");
  const stopped = countOf(round, "canceled");
  if (failed === round.length)
    return span === null ? `${who} failed` : `${who} failed after ${span}`;
  if (stopped === round.length) {
    return span === null ? `${who} stopped` : `${who} stopped after ${span}`;
  }

  return [
    span === null ? `${who} finished` : `${who} finished in ${span}`,
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(stopped > 0 ? [`${stopped} stopped`] : []),
  ].join(", ");
};
