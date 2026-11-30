import type { Subprocess } from "bun";

export const FORCE_KILL_GRACE_MS = 1_500;
export const ABORTED_RUN_WAIT_MS = FORCE_KILL_GRACE_MS + 1_000;

type TerminableProcess = Pick<Subprocess, "kill" | "exited">;

const sendSignal = (proc: TerminableProcess, signal: NodeJS.Signals) => {
  try {
    proc.kill(signal);
  } catch {
    // The process already exited.
  }
};

export const terminateProcess = (
  proc: TerminableProcess,
  graceMs: number = FORCE_KILL_GRACE_MS,
): void => {
  sendSignal(proc, "SIGTERM");
  const timer = setTimeout(() => sendSignal(proc, "SIGKILL"), graceMs);
  void proc.exited.finally(() => clearTimeout(timer));
};
