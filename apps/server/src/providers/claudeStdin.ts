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
  let steering:
    | {
        uuid: string;
        resolve: (ok: boolean) => void;
        timer: ReturnType<typeof setTimeout>;
        result: boolean;
        replayed: boolean;
      }
    | undefined;
  const settleSteer = () => {
    if (!steering) return;
    clearTimeout(steering.timer);
    steering.resolve(steering.replayed);
    steering = undefined;
  };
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
    settleSteer();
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
      const pending = Promise.withResolvers<boolean>();
      const timer = setTimeout(() => {
        const ended = steering?.result;
        settleSteer();
        if (ended) close();
      }, 15000);
      steering = {
        uuid: user.uuid,
        resolve: pending.resolve,
        timer,
        result: false,
        replayed: false,
      };
      const writeSteer = async () => {
        try {
          const written = await sink.write(
            JSON.stringify(interrupt) + "\n" + JSON.stringify(user) + "\n",
          );
          if (steering?.uuid !== user.uuid) return;
          if (written <= 0) return settleSteer();
          await sink.flush();
        } catch {
          if (steering?.uuid === user.uuid) settleSteer();
        }
      };
      void writeSteer();
      return pending.promise;
    },
    // The interrupted result can precede the CLI's replay of the next user message.
    interruptResult: () => {
      if (!steering || steering.result) return false;
      steering.result = true;
      if (steering.replayed) settleSteer();
      return true;
    },
    replay: (uuid: unknown) => {
      if (!steering || steering.uuid !== uuid) return false;
      steering.replayed = true;
      if (!steering.result) return false;
      settleSteer();
      return true;
    },
    pendingSteer: () => steering !== undefined,
    write: (payload: unknown): boolean => {
      if (closed) return false;
      try {
        sink.write(`${JSON.stringify(payload)}\n`);
        void sink.flush();
        return true;
      } catch {
        settleSteer();
        closed = true;
        return false;
      }
    },
    replyStarted: () => {
      replyRunning = true;
      clearWakeTimer();
    },
    replySettled: () => {
      settleSteer();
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
