import type { DelegationLink, Thread, ThreadTurn } from "@scuttle/contracts";
import { crewKeyLabel, memberSeparator } from "@/components/agents/crewModel.ts";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { visibleConversationTurns } from "./conversationTurns.ts";

interface WaitingWorker {
  readonly threadId: string;
  readonly label: string;
}

export interface WaitingOn {
  readonly running: ReadonlyArray<WaitingWorker>;
  readonly asking: ReadonlyArray<WaitingWorker>;
}

const MAX_ANNOUNCED_NAMES = 3;

// Thread status can't decide this: the server marks a thread running before it sends the turn
// that says whether the user will see it.
const hasVisibleOpenTurn = (
  turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin" | "userNote">>,
) => visibleConversationTurns(turns).some((turn) => turn.status === "running");

const toWorker = (link: DelegationLink): WaitingWorker => ({
  threadId: link.childThreadId,
  label: crewKeyLabel(link),
});

export const resolveWaitingOn = (input: {
  readonly thread: Pick<Thread, "id">;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin" | "userNote">>;
  readonly links: ReadonlyArray<DelegationLink>;
}): WaitingOn | null => {
  if (input.turns.length === 0 || hasVisibleOpenTurn(input.turns)) return null;
  const active = input.links
    .filter((link) => link.parentThreadId === input.thread.id && isDelegationActive(link))
    .toReversed();
  if (active.length === 0) return null;
  return {
    running: active.filter((link) => link.status !== "waiting_parent").map(toWorker),
    asking: active.filter((link) => link.status === "waiting_parent").map(toWorker),
  };
};

const askingText = (count: number): string =>
  count === 1 ? "is waiting for an answer" : "are waiting for an answer";

const nameWorkers = (workers: ReadonlyArray<WaitingWorker>): string =>
  workers.length > MAX_ANNOUNCED_NAMES
    ? `${workers.length} workers`
    : workers
        .map((worker, index) => `${memberSeparator(index, workers.length)}${worker.label}`)
        .join("");

export const describeWaitingOn = ({ running, asking }: WaitingOn): string => {
  const parts: Array<string> = [];
  if (running.length > 0) parts.push(`Waiting on ${nameWorkers(running)}`);
  if (asking.length > 0) parts.push(`${nameWorkers(asking)} ${askingText(asking.length)}`);
  return `${parts.join(". ")}.`;
};
