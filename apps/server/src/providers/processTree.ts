import type { Subprocess } from "bun";

type TreeProcess = Pick<Subprocess, "kill" | "pid">;

const trySignal = (send: () => void) => {
  try {
    send();
  } catch {
    // The process or group already exited.
  }
};

/** A detached POSIX child leads its own process group, so one signal reaches every descendant. */
export const killProcessTree = (proc: TreeProcess, signal: NodeJS.Signals): void => {
  if (process.platform === "win32") {
    trySignal(() => {
      Bun.spawn(["taskkill", "/PID", String(proc.pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
        windowsHide: true,
      });
    });
    return;
  }
  trySignal(() => process.kill(-proc.pid, signal));
  trySignal(() => proc.kill(signal));
};
