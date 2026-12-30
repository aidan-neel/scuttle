import type {
  AgentDelegationStatus,
  CompactionStage,
  LiveActivity,
  ThreadLive,
  ThreadStatus,
} from "@scuttle/contracts";

import { isWorkerWorking, queuedLabel } from "./agentStatus.ts";

export const QUIET_AFTER_MS = 45_000;
export const SETTLED_LINGER_MS = 8_000;
const NAMED_WORKERS_MAX = 3;

export type PresenceTone = "default" | "input" | "danger";

export interface Presence {
  readonly kind: LiveActivity["kind"] | "workers";
  readonly phrase: string;
  readonly since: string | null;
  readonly tone: PresenceTone;
  readonly truth?: string | undefined;
  readonly lines?: number | undefined;
  readonly detail?: string | undefined;
  readonly watchQuiet: boolean;
}

export interface CrewMemberStatus {
  readonly name: string;
  readonly queuePosition?: number | undefined;
  readonly status: AgentDelegationStatus;
  readonly starting: boolean;
  readonly childStatus?: ThreadStatus["kind"] | undefined;
  readonly createdAt: string;
  readonly completedAt?: string | undefined;
  readonly resultSummary?: string | undefined;
  readonly ask?: { readonly title: string; readonly createdAt: string } | undefined;
}

export const isMemberActive = (member: Pick<CrewMemberStatus, "status">): boolean =>
  member.status === "queued" || member.status === "running" || member.status === "waiting_parent";

const pad2 = (value: number) => String(value).padStart(2, "0");

/** `9s`, `1m 08s`, `1h 02m`: the zero padding keeps the digits from shifting as they tick. */
export const formatLiveElapsed = (ms: number): string => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${pad2(secs % 60)}s`;
  return `${Math.floor(mins / 60)}h ${pad2(mins % 60)}m`;
};

/** `9s`, `1m`, `2h`: only the largest unit. */
export const formatShortElapsed = (ms: number): string => formatLiveElapsed(ms).replace(/ .*/, "");

export const elapsedSince = (since: string, nowMs: number): number =>
  Math.max(0, nowMs - Date.parse(since));

export const joinNames = (names: ReadonlyArray<string>): string => {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** The server joins an ask to its subject with a middle dot; a colon reads as a sentence. */
export const plainPhrase = (phrase: string): string => phrase.replace(" · ", ": ");

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const SETTLED_PHRASE = { done: "Done", failed: "Stopped on an error", stopped: "Stopped" } as const;

const COMPACTING_STAGE_PHRASE: Record<CompactionStage, string> = {
  "flushing-memories": "Saving memories before compacting",
  summarizing: "Summarizing conversation",
  "rolling-over": "Compacting context",
};

export const activityPresence = (live: ThreadLive): Presence => {
  const activity = live.activity;
  switch (activity.kind) {
    case "thinking":
      return {
        kind: "thinking",
        phrase: "Thinking",
        since: activity.since,
        tone: "default",
        watchQuiet: true,
      };
    case "writing":
      return {
        kind: "writing",
        phrase: "Writing the reply",
        since: activity.since,
        tone: "default",
        watchQuiet: false,
      };
    case "blocked":
      return {
        kind: "blocked",
        phrase: plainPhrase(activity.phrase),
        since: activity.since,
        tone: "input",
        watchQuiet: false,
      };
    case "compacting":
      return {
        kind: "compacting",
        phrase: COMPACTING_STAGE_PHRASE[activity.stage],
        since: activity.since,
        tone: "default",
        watchQuiet: false,
      };
    case "tool":
      return {
        kind: "tool",
        phrase: activity.note ?? activity.phrase,
        truth: activity.note === undefined ? undefined : lowerFirst(activity.phrase),
        since: activity.since,
        tone: "default",
        lines: activity.output?.lines,
        watchQuiet: activity.activityKind !== "compaction",
      };
    case "settled":
      return {
        kind: "settled",
        phrase: SETTLED_PHRASE[activity.outcome],
        since: null,
        detail: `worked for ${formatLiveElapsed(activity.workedMs)}`,
        tone: activity.outcome === "failed" ? "danger" : "default",
        watchQuiet: false,
      };
  }
};

const waitingPhrase = (names: ReadonlyArray<string>) =>
  names.length > NAMED_WORKERS_MAX
    ? `Waiting on ${names.length} workers`
    : `Waiting on ${joinNames(names)}`;

export const workersNeedYouPhrase = (names: ReadonlyArray<string>): string => {
  if (names.length > NAMED_WORKERS_MAX) return `${names.length} workers need your OK`;
  return `${joinNames(names)} ${names.length === 1 ? "needs" : "need"} your OK`;
};

const latest = (stamps: ReadonlyArray<string>) => stamps.toSorted().at(-1) ?? null;

export const resolveLeadPresence = (
  live: ThreadLive | undefined,
  crew: ReadonlyArray<CrewMemberStatus>,
): Presence | null => {
  if (live !== undefined && live.activity.kind !== "settled") return activityPresence(live);
  const active = crew.filter(isMemberActive);
  if (active.length > 0) {
    const settledAt = live?.activity.kind === "settled" ? live.activity.since : null;
    const since = latest([
      ...active.map((member) => member.createdAt),
      ...(settledAt ? [settledAt] : []),
    ]);
    return {
      kind: "workers",
      phrase: waitingPhrase(active.map((member) => member.name)),
      since,
      tone: "default",
      watchQuiet: false,
    };
  }
  if (live === undefined) return null;
  const settled = activityPresence(live);
  const finished = crew.filter((member) => member.status === "completed").length;
  if (finished === 0) return settled;
  const workers = finished === 1 ? "1 worker finished" : `${finished} workers finished`;
  return { ...settled, phrase: `${settled.phrase}, ${workers}` };
};

const firstLine = (text: string | undefined) =>
  text
    ?.split("\n")
    .find((line) => line.trim())
    ?.trim();

const STATUS_PHRASE: Record<AgentDelegationStatus, string> = {
  queued: "Queued",
  running: "Working",
  waiting_parent: "Asking the Lead",
  needs_review: "Needs review",
  completed: "Done",
  failed: "Failed",
  canceled: "Stopped",
};

export const resolveWorkerPresence = (
  live: ThreadLive | undefined,
  member: CrewMemberStatus,
): Presence => {
  if (member.status === "queued")
    return {
      kind: "settled",
      phrase: queuedLabel(member.queuePosition),
      since: null,
      tone: "default",
      watchQuiet: false,
    };
  if (member.ask !== undefined) {
    return {
      kind: "blocked",
      phrase: `Needs your OK: ${member.ask.title}`,
      since: member.ask.createdAt,
      tone: "input",
      watchQuiet: false,
    };
  }
  if (isMemberActive(member) && live !== undefined && live.activity.kind !== "settled") {
    return activityPresence(live);
  }
  const done = member.status === "completed" ? firstLine(member.resultSummary) : undefined;
  return {
    kind: isMemberActive(member) ? "thinking" : "settled",
    phrase: done ?? STATUS_PHRASE[member.status],
    since: isMemberActive(member) ? member.createdAt : null,
    tone: member.status === "failed" ? "danger" : "default",
    watchQuiet: false,
  };
};

export interface CrewCounts {
  readonly working: number;
  readonly queued?: number;
  readonly waiting?: number;
  readonly needsYou: number;
  readonly done: number;
}

export const isMemberWorking = (member: CrewMemberStatus) =>
  isWorkerWorking(member, member.childStatus, member.ask !== undefined);

export const memberNeedsYou = (member: CrewMemberStatus) =>
  member.status !== "queued" &&
  (member.ask !== undefined || (isMemberActive(member) && member.childStatus === "needs-input"));

export const countCrew = (crew: ReadonlyArray<CrewMemberStatus>): CrewCounts => ({
  working: crew.filter(isMemberWorking).length,
  queued: crew.filter((member) => member.status === "queued").length,
  waiting: crew.filter(
    (member) =>
      member.status !== "queued" &&
      isMemberActive(member) &&
      !isMemberWorking(member) &&
      !memberNeedsYou(member),
  ).length,
  needsYou: crew.filter(memberNeedsYou).length,
  done: crew.filter((member) => !isMemberActive(member)).length,
});

export const crewSummary = ({
  working,
  queued = 0,
  waiting = 0,
  needsYou,
  done,
}: CrewCounts): string =>
  [
    working > 0 ? `${working} working` : null,
    queued > 0 ? `${queued} queued` : null,
    waiting > 0 ? `${waiting} waiting` : null,
    needsYou > 0 ? `${needsYou} ${needsYou === 1 ? "needs" : "need"} you` : null,
    done > 0 ? `${done} done` : null,
  ]
    .filter((part) => part !== null)
    .join(", ");

export const quietForMs = (
  presence: Pick<Presence, "watchQuiet">,
  lastEventAt: number | undefined,
  nowMs: number,
): number | null => {
  if (!presence.watchQuiet || lastEventAt === undefined) return null;
  const quiet = nowMs - lastEventAt;
  return quiet >= QUIET_AFTER_MS ? quiet : null;
};
