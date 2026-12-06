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
/** The newest round while any of its workers runs: it stays in the tail instead of under a turn. */
export const liveRoundKey = (
  rounds: ReadonlyMap<string, ReadonlyArray<RoundDelegation>>,
): string | undefined => {
  const last = [...rounds].at(-1);
  return last !== undefined && last[1].some(isDelegationActive) ? last[0] : undefined;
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

export type LeadSpot =
  | { readonly kind: "turn"; readonly turnId: string }
  | { readonly kind: "crew"; readonly turnId: string }
  | { readonly kind: "none" };

/**
 * Where the Lead's one face sits: beside the crew row while the Lead waits on its workers, else on
 * the newest turn while it runs (its work row, then its reply's first line), else on its latest
 * words. A turn that settled without words never takes the face from an earlier reply.
 */
export const leadSpotFor = (input: {
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "id" | "assistantMessage" | "status">>;
  readonly crewTurnId: string | undefined;
}): LeadSpot => {
  if (input.crewTurnId !== undefined) return { kind: "crew", turnId: input.crewTurnId };
  const last = input.turns.at(-1);
  if (last === undefined) return { kind: "none" };
  if (last.status === "running") return { kind: "turn", turnId: last.id };
  const replied = input.turns.findLast((turn) => turn.assistantMessage.trim().length > 0);
  return { kind: "turn", turnId: (replied ?? last).id };
};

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

export const receiptText = (
  round: ReadonlyArray<Pick<AgentDelegation, "status">>,
  names: ReadonlyArray<string>,
): string => {
  const who = namedWorkers(names) === null ? workerCount(names.length) : joinNames(names);
  const failed = round.filter((delegation) => delegation.status === "failed").length;
  const stopped = round.filter((delegation) => delegation.status === "canceled").length;
  if (failed === round.length) return `${who} failed`;
  if (stopped === round.length) return `${who} stopped`;
  const misses = [
    failed > 0 ? plural(failed, "failed") : null,
    stopped > 0 ? plural(stopped, "stopped") : null,
  ].filter((part) => part !== null);
  return [`${who} finished`, ...misses].join(" · ");
};
