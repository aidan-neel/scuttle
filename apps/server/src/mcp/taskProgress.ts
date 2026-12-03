import type { ActivityItem, AgentDelegationQuestion, ThreadTurn } from "@scuttle/contracts";
import { compactionTelemetry } from "../services/turnCost.ts";
import type { RunningTelemetry } from "./delegationMcpTypes.ts";

const DETAIL_LIMIT = 200;
const ASK_PARENT_CALL = /ask[ _]parent/i;
// A worker on the HTTP bridge asks from a shell call, so only the URL identifies it.
const ASK_PARENT_URL = /\/api\/(?:agents\/[^\s"'/]+\/)?delegations\/[^\s"'/]+\/ask(?![\w/-])/;
const NO_USAGE_REASON =
  "No token usage has been reported for this run yet; it arrives after the first model call completes, or only at the end for some providers.";

const clip = (text: string) => {
  if (text.length <= DETAIL_LIMIT) return text;
  const head = text.slice(0, DETAIL_LIMIT);
  const space = head.lastIndexOf(" ");
  return `${space > DETAIL_LIMIT / 2 ? head.slice(0, space) : head}…`;
};

const describeCall = (call: ActivityItem, label: string) =>
  `${label}${call.detail ? `: ${clip(call.detail)}` : ""}`;

const toolCalls = (activities: ReadonlyArray<ActivityItem>) =>
  activities.filter((a) => a.kind !== "thinking" && a.kind !== "compaction");

export const describeWorkerActivity = (
  activities: ReadonlyArray<ActivityItem>,
  answeredAt?: string,
): string => {
  const calls = toolCalls(activities);
  const wasAnsweredAsk = (call: ActivityItem) =>
    answeredAt !== undefined &&
    answeredAt >= call.startedAt &&
    (ASK_PARENT_CALL.test(call.activeLabel) || ASK_PARENT_URL.test(call.detail ?? ""));
  const compacting = activities.findLast((a) => a.kind === "compaction" && a.status === "running");
  if (compacting) {
    return `${compacting.activeLabel} (${calls.length} tool calls so far in this turn)`;
  }
  const running = calls.findLast((a) => a.status === "running");
  if (running) {
    const position = `(tool call ${calls.length} of this turn)`;
    // The harness keeps the blocked ask_parent call running until the worker reads the answer.
    return wasAnsweredAsk(running)
      ? `Resumed after the parent answered ${position}`
      : `${describeCall(running, running.activeLabel)} ${position}`;
  }
  const last = calls.at(-1);
  if (!last) return "Thinking; no tool calls yet in this turn";
  if (wasAnsweredAsk(last)) {
    return `Resumed after the parent answered; between tool calls (${calls.length} so far in this turn)`;
  }
  const failed = last.status === "failed" ? " (failed)" : "";
  return `Between tool calls (${calls.length} so far in this turn). Last: ${describeCall(last, last.label)}${failed}`;
};

export const blockedOnParentMs = (
  questions: ReadonlyArray<Pick<AgentDelegationQuestion, "createdAt" | "answeredAt">>,
  run: { readonly startedAt: string; readonly endedAt: string },
): number =>
  questions
    .filter((q) => q.createdAt >= run.startedAt && q.createdAt <= run.endedAt)
    .reduce((total, q) => {
      const answered = q.answeredAt ?? run.endedAt;
      const until = answered < run.endedAt ? answered : run.endedAt;
      return total + Math.max(0, Date.parse(until) - Date.parse(q.createdAt));
    }, 0);

export const describeRunningRun = (
  turn: Pick<ThreadTurn, "id" | "startedAt" | "activities" | "usage">,
  blockedMs: number,
  nowMs: number,
): RunningTelemetry => ({
  scope: "running",
  turnId: turn.id,
  elapsedMs: Math.max(0, nowMs - Date.parse(turn.startedAt)),
  blockedOnParentMs: blockedMs,
  toolCalls: toolCalls(turn.activities).length,
  ...compactionTelemetry(turn.activities, nowMs),
  ...(turn.usage
    ? { lastCallUsage: turn.usage }
    : { lastCallUsage: null, tokensUnavailableReason: NO_USAGE_REASON }),
});
