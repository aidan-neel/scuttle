import { isObject } from "./guards.ts";
import type { ApprovalDecision } from "./types.ts";

const BACKGROUND_WAKE_GRACE_MS = 30_000;

type ClaudeStdinSink = Pick<Bun.FileSink, "write" | "flush" | "end">;

export const countLiveBackgroundTasks = (tasks: unknown): number =>
  Array.isArray(tasks) ? tasks.filter((task) => isObject(task) && task.ambient !== true).length : 0;

/**
 * Claude Code answers tool permission requests over stdin, and once stdin ends every later
 * request fails with "Stream closed". A background task that finishes after a `result` wakes the
 * model for another reply in the same process, so stdin stays open until no reply is running and
 * no background task is live.
 */
export const makeClaudeStdin = (
  sink: ClaudeStdinSink,
  wakeGraceMs: number = BACKGROUND_WAKE_GRACE_MS,
) => {
  let closed = false;
  let steering = false;
  let replyRunning = true;
  let liveTasks = 0;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingApprovals = new Set<(decision: ApprovalDecision) => void>();

  const clearWakeTimer = () => {
    if (wakeTimer !== undefined) clearTimeout(wakeTimer);
    wakeTimer = undefined;
  };

  const close = () => {
    clearWakeTimer();
    if (closed) return;
    closed = true;
    try {
      void sink.end();
    } catch {}
  };

  return {
    pendingApprovals,
    steer: async (prompt: string) => {
      if (closed || !replyRunning || steering || pendingApprovals.size) return false;
      const interrupt = {
        type: "control_request",
        request_id: crypto.randomUUID(),
        request: { subtype: "interrupt" },
      };
      const user = {
        type: "user",
        uuid: crypto.randomUUID(),
        message: { role: "user", content: prompt },
      };
      steering = true;
      try {
        sink.write(JSON.stringify(interrupt) + "\n" + JSON.stringify(user) + "\n");
        await sink.flush();
        return true;
      } catch {
        steering = false;
        return false;
      }
    },
    // The interrupt ends the current reply with an error result before the queued user message runs.
    consumeSteer: () => {
      const pending = steering;
      steering = false;
      return pending;
    },
    write: (payload: unknown): boolean => {
      if (closed) return false;
      try {
        sink.write(`${JSON.stringify(payload)}\n`);
        void sink.flush();
        return true;
      } catch {
        closed = true;
        return false;
      }
    },
    replyStarted: () => {
      replyRunning = true;
      clearWakeTimer();
    },
    replySettled: () => {
      replyRunning = false;
      if (liveTasks === 0) close();
    },
    backgroundTasksChanged: (count: number) => {
      liveTasks = count;
      if (replyRunning || count > 0 || closed) return;
      clearWakeTimer();
      wakeTimer = setTimeout(close, wakeGraceMs);
    },
    /** Ends the turn early and denies the approvals still waiting on the user. */
    endTurn: (reason: string) => {
      for (const resolve of pendingApprovals) {
        resolve({ optionId: "deny", customText: reason });
      }
      pendingApprovals.clear();
      close();
    },
  };
};
