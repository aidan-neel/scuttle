import type { DelegationLink, Thread, ThreadTurn } from "@scuttle/contracts";
import { crewKeyLabel, memberSeparator } from "@/components/agents/crewModel.ts";
import { isDelegationActive } from "@/lib/agentStatus.ts";

export interface WaitingWorker {
  readonly threadId: string;
  readonly label: string;
}

export interface WaitingOn {
  readonly running: ReadonlyArray<WaitingWorker>;
  readonly asking: ReadonlyArray<WaitingWorker>;
}

export const MAX_LISTED_WORKERS = 3;

export interface WorkerListing {
  readonly listed: ReadonlyArray<WaitingWorker>;
  readonly hiddenCount: number;
}

const hasOpenTurn = (
  status: Thread["status"],
  turns: ReadonlyArray<Pick<ThreadTurn, "status">>,
): boolean =>
  status.kind === "running" ||
  status.kind === "needs-input" ||
  turns.some((turn) => turn.status === "running");

const toWorker = (link: DelegationLink): WaitingWorker => ({
  threadId: link.childThreadId,
  label: crewKeyLabel(link),
});

/** Links arrive newest first; the line lists workers in the order the agent started them. */
export const resolveWaitingOn = (input: {
  readonly thread: Pick<Thread, "id" | "status">;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status">>;
  readonly links: ReadonlyArray<DelegationLink>;
}): WaitingOn | null => {
  if (input.turns.length === 0 || hasOpenTurn(input.thread.status, input.turns)) return null;
  const active = input.links
    .filter((link) => link.parentThreadId === input.thread.id && isDelegationActive(link))
    .toReversed();
  if (active.length === 0) return null;
  return {
    running: active.filter((link) => link.status === "running").map(toWorker),
    asking: active.filter((link) => link.status === "waiting_parent").map(toWorker),
  };
};

export const listWorkers = (
  workers: ReadonlyArray<WaitingWorker>,
  expanded: boolean,
): WorkerListing => {
  if (expanded || workers.length <= MAX_LISTED_WORKERS) return { listed: workers, hiddenCount: 0 };
  const listed = workers.slice(0, MAX_LISTED_WORKERS - 1);
  return { listed, hiddenCount: workers.length - listed.length };
};

export const askingText = (count: number): string =>
  count === 1 ? "is waiting for an answer" : "are waiting for an answer";

const nameWorkers = (workers: ReadonlyArray<WaitingWorker>): string =>
  workers.length > MAX_LISTED_WORKERS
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
