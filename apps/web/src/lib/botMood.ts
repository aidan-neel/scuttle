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

export const BOT_IDLE_ROUTINES = ["look", "peek", "stretch"] as const;

export type BotIdleRoutine = (typeof BOT_IDLE_ROUTINES)[number];

export interface BotIdlePersonality {
  readonly routine: BotIdleRoutine;
  readonly cycleMs: number;
  readonly blinkMs: number;
  readonly phase: number;
}

const hashSeed = (seed: string): number => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 0x01000193);
  }

  return hash >>> 0;
};

export const botIdlePersonality = (seed: string): BotIdlePersonality => {
  const hash = hashSeed(seed);

  return {
    routine: BOT_IDLE_ROUTINES[hash % BOT_IDLE_ROUTINES.length] ?? "look",
    cycleMs: 8_000 + ((hash >>> 4) % 9) * 500,
    blinkMs: 4_300 + ((hash >>> 10) % 7) * 400,
    phase: ((hash >>> 16) % 1000) / 1000,
  };
};
