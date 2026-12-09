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
 * The crew rows of a conversation: one per round of workers. A round whose workers were still
 * running when the next round started joins it, so the crew never shows two live rows or two
 * clocks. Each round sits after the newest turn that started before the round ended: a prompt sent
 * while workers run moves the live row under it, and the Lead's wake-up turn lands below it. The
 * placement only depends on timestamps, so a row stays put as its workers settle.
 */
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

/**
 * How long the crew row keeps reading Waiting on, and keeps its clock, after the Lead's own turn
 * takes the live edge, so a reply that starts within a second never flips the row over and back.
 */
export const LEAD_WORK_HOLD_MS = 1_200;

const NAMED_MAX = 3;

export const workerCount = (count: number): string =>
  count === 1 ? "1 worker" : `${count} workers`;

export const namedWorkers = <Named>(workers: ReadonlyArray<Named>): ReadonlyArray<Named> | null =>
  workers.length > 0 && workers.length <= NAMED_MAX ? workers : null;

export const nameSeparator = (index: number, total: number): string => {
  if (index === 0) return "";
  return index === total - 1 ? " & " : ", ";
};

export const crewVerb = (active: ReadonlyArray<Pick<AgentDelegation, "status">>): string =>
  active.length > 0 && active.every((delegation) => delegation.status === "waiting_parent")
    ? "Answering"
    : "Waiting on";

export const roundSpan = (round: ReadonlyArray<RoundDelegation>): string | null => {
  const start = startOf(round);
  const end = endOf(round);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? formatLiveElapsed(end - start)
    : null;
};

export const roundSince = (round: ReadonlyArray<Pick<AgentDelegation, "createdAt">>) =>
  round.map((delegation) => delegation.createdAt).toSorted()[0];

const plural = (count: number, word: string) => `${count} ${word}`;

const outcome = (who: string, failed: number, stopped: number, total: number) => {
  if (failed === total) return `${who} failed`;
  if (stopped === total) return `${who} stopped`;
  return `${who} finished`;
};

/** One line per settled round: who and how it ended, how long it took, then what went wrong. */
export const receiptText = (
  round: ReadonlyArray<Pick<AgentDelegation, "status">>,
  names: ReadonlyArray<string>,
  span: string | null,
): string => {
  const who = namedWorkers(names) === null ? workerCount(names.length) : joinNames(names);
  const failed = round.filter((delegation) => delegation.status === "failed").length;
  const stopped = round.filter((delegation) => delegation.status === "canceled").length;
  const mixed = failed < round.length && stopped < round.length;
  return [
    outcome(who, failed, stopped, round.length),
    span === null ? null : `worked for ${span}`,
    mixed && failed > 0 ? plural(failed, "failed") : null,
    mixed && stopped > 0 ? plural(stopped, "stopped") : null,
  ]
    .filter((part) => part !== null)
    .join(", ");
};
