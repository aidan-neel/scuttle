import type { AgentDelegation, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useState } from "react";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { isWorkerWorking } from "@/lib/agentStatus.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { memberNeedsYou } from "@/lib/livePresence.ts";
import { CrewRow } from "./CrewRow.tsx";
import { tailRoundKey } from "./crewRounds.ts";

export type PlacedTurn = Pick<ThreadTurn, "id" | "startedAt">;

/**
 * The turns as handoffs and crew rounds place against them. A reply that streams in keeps the
 * same list, so the rows after each turn keep their props and skip the render.
 */
export function usePlacedTurns<T extends PlacedTurn>(turns: ReadonlyArray<T>): ReadonlyArray<T> {
  const [placed, setPlaced] = useState(turns);
  const same =
    placed.length === turns.length &&
    placed.every((turn, index) => {
      const next = turns[index];
      return next !== undefined && turn.id === next.id && turn.startedAt === next.startedAt;
    });
  if (!same) setPlaced(turns);

  return same ? placed : turns;
}

export type CrewRounds = ReadonlyMap<string, ReadonlyArray<AgentDelegation>>;

interface CrewTailOptions {
  readonly turns: ReadonlyArray<PlacedTurn>;
  readonly rounds: CrewRounds;
  readonly crew: Pick<Crew, "members">;
  readonly railOpen: boolean;
}

export interface CrewTail {
  /** The round the live tail holds: the newest one while it sits under the last turn. */
  readonly tailTurnId: string | undefined;
  /** Props for the live tail's crew row, whether it still runs, and whether it hands over. */
  readonly liveTail: {
    readonly crewRow: ReactNode;
    readonly crewRowLive: boolean;
    readonly handingOver: boolean;
  };
  /** The crew row that lands under a turn with the tail's handover motion. */
  readonly turnCrewRow: (turnId: string) => ReactNode;
}

export function useCrewTail({ turns, rounds, crew, railOpen }: CrewTailOptions): CrewTail {
  const threads = useWorkspaceSelector((s) => s.threads);
  const statusById = new Map(threads.map((thread) => [thread.id, thread.status.kind]));
  const needsYou = new Set(crew.members.filter(memberNeedsYou).map((m) => m.delegationId));
  const working = new Set<string>();
  for (const round of rounds.values()) {
    for (const worker of round) {
      if (
        isWorkerWorking(
          worker.status,
          statusById.get(worker.childThreadId),
          needsYou.has(worker.id),
        )
      ) {
        working.add(worker.id);
      }
    }
  }
  const tailTurnId = tailRoundKey(rounds, turns.at(-1)?.id);
  // The round the tail let go of this commit lands under its turn, right where the tail held it.
  const [tail, setTail] = useState({ turnId: tailTurnId, handedOver: tailTurnId });
  if (tail.turnId !== tailTurnId) {
    const handedOver =
      tail.turnId !== undefined && rounds.has(tail.turnId) ? tail.turnId : undefined;
    setTail({ turnId: tailTurnId, handedOver });
  }

  const crewRow = (turnId: string | undefined) => {
    const round = turnId === undefined ? undefined : rounds.get(turnId);
    if (round === undefined) return null;

    return (
      <CrewRow delegations={round} working={working} needsYou={needsYou} railOpen={railOpen} />
    );
  };

  const turnCrewRow = (turnId: string) => (
    <AnimatePresence initial={false}>
      {turnId !== tailTurnId && rounds.has(turnId) && (
        <HeightReveal key="crew-row" arrives={turnId === tail.handedOver ? "in-place" : "reveal"}>
          {crewRow(turnId)}
        </HeightReveal>
      )}
    </AnimatePresence>
  );

  return {
    tailTurnId,
    liveTail: {
      crewRow: crewRow(tailTurnId),
      crewRowLive: rounds.get(tailTurnId ?? "")?.some((d) => working.has(d.id)) === true,
      handingOver: tail.handedOver !== undefined,
    },
    turnCrewRow,
  };
}
