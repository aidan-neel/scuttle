import { isLiveActive, type Thread, type ThreadLive, type ThreadTurn } from "@scuttle/contracts";
import type { AgentActivityStatus } from "@/lib/agentStatus.ts";

export const BOT_MOODS = [
  "idle",
  "thinking",
  "working",
  "streaming",
  "waiting",
  "compacting",
  "happy",
  "error",
  "sleeping",
  "offline",
] as const;

export type BotMood = (typeof BOT_MOODS)[number];

const BUSY_MOODS: ReadonlySet<BotMood> = new Set([
  "thinking",
  "working",
  "streaming",
  "compacting",
]);

export const CELEBRATE_MS = 3_000;

interface BotMoodInput {
  readonly status: AgentActivityStatus;
  readonly thread?: Thread | undefined;
  readonly lastTurn?: ThreadTurn | undefined;
  readonly live?: ThreadLive | undefined;
  readonly compacting?: boolean | undefined;
  readonly online?: boolean | undefined;
}

const isStreamingReply = (turn: ThreadTurn | undefined): boolean =>
  turn?.status === "running" &&
  turn.assistantMessage.length > 0 &&
  !turn.activities.some((activity) => activity.status === "running");

const isCompacting = (turn: ThreadTurn | undefined): boolean =>
  turn?.status === "running" &&
  turn.activities.some(
    (activity) => activity.kind === "compaction" && activity.status === "running",
  );

/** What a live thread's current step looks like on its face, or null once it has settled. */
export const liveMoodFor = (live: ThreadLive | undefined): BotMood | null => {
  if (!isLiveActive(live)) return null;
  const { activity } = live;
  switch (activity.kind) {
    case "thinking":
      return "thinking";
    case "writing":
      return "streaming";
    case "blocked":
      return "waiting";
    case "tool":
      return activity.activityKind === "compaction" ? "compacting" : "working";
    case "settled":
      return null;
  }
};

const runningMood = (
  thread: Thread | undefined,
  lastTurn: ThreadTurn | undefined,
  live: ThreadLive | undefined,
): BotMood => {
  if (isCompacting(lastTurn)) return "compacting";
  const fromLive = liveMoodFor(live);
  if (fromLive !== null) return fromLive;
  if (thread?.status.kind !== "running") return "working";
  if (isStreamingReply(lastTurn)) return "streaming";

  return thread.status.phase === "thinking" ? "thinking" : "working";
};

export const botMoodFor = ({
  status,
  thread,
  lastTurn,
  live,
  compacting = false,
  online = true,
}: BotMoodInput): BotMood => {
  if (!online) return "offline";
  switch (status.kind) {
    case "needs-input":
      return "waiting";
    case "error":
      return "error";
    case "working":
      return compacting ? "compacting" : runningMood(thread, lastTurn, live);
    case "idle":
      if (compacting) return "compacting";
      return lastTurn?.status === "interrupted" ? "sleeping" : "idle";
  }
};

export const celebratesAfter = (previous: BotMood, next: BotMood): boolean =>
  next === "idle" && BUSY_MOODS.has(previous);

export type BotCue = "attention" | "danger" | "done" | "offline";

const MOOD_CUE: Readonly<Record<BotMood, BotCue | null>> = {
  idle: null,
  thinking: null,
  working: null,
  streaming: null,
  compacting: null,
  sleeping: null,
  waiting: "attention",
  happy: "done",
  error: "danger",
  offline: "offline",
};

/** The badge a face wears: only states that ask the user to look; busy faces already move. */
export const botCueFor = (mood: BotMood): BotCue | null => MOOD_CUE[mood];

export const BOT_IDLE_ROUTINES = ["look", "peek", "stretch"] as const;

export type BotIdleRoutine = (typeof BOT_IDLE_ROUTINES)[number];

export interface BotIdlePersonality {
  readonly routine: BotIdleRoutine;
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
    phase: ((hash >>> 16) % 1000) / 1000,
  };
};
