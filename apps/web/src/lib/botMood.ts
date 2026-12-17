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

export const isLiveCompacting = (live: ThreadLive | undefined): boolean =>
  isLiveActive(live) &&
  (live.activity.kind === "compacting" ||
    (live.activity.kind === "tool" && live.activity.activityKind === "compaction"));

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
    case "compacting":
      return "compacting";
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
      if (compacting || isLiveCompacting(live)) return "compacting";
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

/** The badge a face wears: only states that ask the user to look. */
export const botCueFor = (mood: BotMood): BotCue | null => MOOD_CUE[mood];
