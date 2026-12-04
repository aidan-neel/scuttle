import type { Thread, ThreadTurn } from "@scuttle/contracts";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";

export const BOT_MOODS = [
  "idle",
  "thinking",
  "working",
  "streaming",
  "waiting",
  "happy",
  "error",
  "sleeping",
] as const;

export type BotMood = (typeof BOT_MOODS)[number];

const BUSY_MOODS: ReadonlySet<BotMood> = new Set(["thinking", "working", "streaming"]);

export const CELEBRATE_MS = 2_400;

interface BotMoodInput {
  readonly status: AgentActivityStatus;
  readonly thread?: Thread | undefined;
  readonly lastTurn?: ThreadTurn | undefined;
}

const isStreamingReply = (turn: ThreadTurn | undefined): boolean =>
  turn?.status === "running" &&
  turn.assistantMessage.length > 0 &&
  !turn.activities.some((activity) => activity.status === "running");

const runningMood = (thread: Thread | undefined, lastTurn: ThreadTurn | undefined): BotMood => {
  if (thread?.status.kind !== "running") return "working";
  if (isStreamingReply(lastTurn)) return "streaming";

  return thread.status.phase === "thinking" ? "thinking" : "working";
};

export const botMoodFor = ({ status, thread, lastTurn }: BotMoodInput): BotMood => {
  switch (status.kind) {
    case "needs-input":
      return "waiting";
    case "error":
      return "error";
    case "working":
      return runningMood(thread, lastTurn);
    case "idle":
      return lastTurn?.status === "interrupted" ? "sleeping" : "idle";
  }
};

export const celebratesAfter = (previous: BotMood, next: BotMood): boolean =>
  next === "idle" && BUSY_MOODS.has(previous);
