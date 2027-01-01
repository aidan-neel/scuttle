import type { AgentDelegation, PendingApproval, ThreadLive } from "@scuttle/contracts";
import { isQuestionApproval } from "@/components/thread/questionModel.ts";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import type { RingStatus } from "@/components/ui/StatusRing.tsx";
import { type BotMood, liveMoodFor } from "@/lib/botMood.ts";

export interface WorkerStatus {
  readonly text: string;
  readonly tone: "quiet" | "attention" | "danger";
}

const STATUS: Record<AgentDelegation["status"], WorkerStatus> = {
  queued: { text: "Queued", tone: "quiet" },
  running: { text: "Working", tone: "quiet" },
  waiting_parent: { text: "Waiting", tone: "quiet" },
  needs_review: { text: "Needs review", tone: "attention" },
  completed: { text: "Done", tone: "quiet" },
  failed: { text: "Failed", tone: "danger" },
  canceled: { text: "Stopped", tone: "quiet" },
};

export const STATUS_TONE: Record<WorkerStatus["tone"], string> = {
  quiet: "text-fg-muted",
  attention: "text-attention",
  danger: "text-danger",
};

export const workerStatus = (
  delegation: Pick<AgentDelegation, "status">,
  ask: PendingApproval | undefined,
): WorkerStatus => {
  if (ask === undefined) return STATUS[delegation.status];

  return {
    text: isQuestionApproval(ask) ? "Needs your answer" : "Needs your OK",
    tone: "attention",
  };
};

export const workerMood = (
  delegation: Pick<AgentDelegation, "status">,
  needsYou: boolean,
  live?: ThreadLive | undefined,
): BotMood => {
  if (needsYou || delegation.status === "waiting_parent") return "waiting";
  if (delegation.status === "failed") return "error";
  if (delegation.status === "completed") return "happy";
  if (delegation.status === "canceled") return "sleeping";
  if (!isDelegationActive(delegation)) return "idle";

  return liveMoodFor(live) ?? "working";
};

/** Still someone's concern: at work, waiting to be read, or broken. */
export const isOpenWorker = ({ status }: Pick<AgentDelegation, "status">): boolean =>
  status !== "completed" && status !== "canceled";

const WORKER_RING: Record<AgentDelegation["status"], RingStatus> = {
  queued: "queued",
  running: "working",
  waiting_parent: "queued",
  needs_review: "ready",
  completed: "done",
  failed: "failed",
  canceled: "done",
};

export const workerRing = (
  delegation: Pick<AgentDelegation, "status">,
  needsYou: boolean,
): RingStatus => (needsYou ? "needs-input" : WORKER_RING[delegation.status]);
