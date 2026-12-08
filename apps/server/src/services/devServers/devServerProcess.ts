import { spawn } from "node:child_process";

const IS_WINDOWS = process.platform === "win32";

export interface ExitInfo {
  readonly exitCode: number | null;
  readonly signal: string | null;
}

export interface ShellProcess {
  readonly pid: number;
  readonly exited: Promise<ExitInfo>;
  readonly signalGroup: (signal: "SIGTERM" | "SIGKILL") => void;
  readonly groupAlive: () => boolean;
}

export interface SpawnShellInput {
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  readonly onData: (stream: "stdout" | "stderr", text: string) => void;
  readonly onClosed: () => void;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

const killWindowsTree = (pid: number): void => {
  const killer = spawn("taskkill", ["/T", "/F", "/PID", String(pid)], {
    stdio: "ignore",
    windowsHide: true,
  });
  killer.on("error", () => {});
};

const signalUnixGroup = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
};

const unixGroupAlive = (pid: number): boolean => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const spawnShell = (input: SpawnShellInput): Promise<ShellProcess> =>
  new Promise((resolve, reject) => {
    const child = IS_WINDOWS
      ? spawn("cmd.exe", ["/d", "/s", "/c", input.command], {
          cwd: input.cwd,
          env: input.env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          windowsVerbatimArguments: true,
        })
      : spawn("sh", ["-c", input.command], {
          cwd: input.cwd,
          env: input.env,
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });

    let exitedFlag = false;
    let settled = false;
    let openStreams = 2;
    let finishExit: (info: ExitInfo) => void = () => {};
    const exited = new Promise<ExitInfo>((done) => {
      finishExit = done;
    });

    const streamClosed = () => {
      openStreams -= 1;
      if (openStreams === 0) input.onClosed();
    };

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (text: string) => input.onData("stdout", text));
    child.stderr?.on("data", (text: string) => input.onData("stderr", text));
    child.stdout?.on("close", streamClosed);
    child.stderr?.on("close", streamClosed);

    child.once("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
        return;
      }
      exitedFlag = true;
      finishExit({ exitCode: null, signal: null });
    });
    child.once("exit", (exitCode, signal) => {
      exitedFlag = true;
      finishExit({ exitCode, signal });
    });
    child.once("spawn", () => {
      if (settled) return;
      settled = true;

      const pid = child.pid;
      if (pid === undefined) {
        reject(new Error("The shell started without a process id."));
        return;
      }

      resolve({
        pid,
        exited,
        signalGroup: (signal) => {
          if (IS_WINDOWS) {
            if (!exitedFlag) killWindowsTree(pid);
            return;
          }
          signalUnixGroup(pid, signal);
        },
        groupAlive: () => (IS_WINDOWS ? !exitedFlag : unixGroupAlive(pid)),
      });
    });
  });

const waitUntil = async (done: () => boolean, deadline: number): Promise<boolean> => {
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await sleep(25);
  }

  return true;
};

export const terminateProcess = async (proc: ShellProcess, graceMs: number): Promise<void> => {
  proc.signalGroup("SIGTERM");

  const gone = await waitUntil(() => !proc.groupAlive(), Date.now() + graceMs);
  if (gone) {
    await proc.exited;
    return;
  }

  proc.signalGroup("SIGKILL");
  await waitUntil(() => !proc.groupAlive(), Date.now() + 2_000);
  await Promise.race([proc.exited, sleep(2_000)]);
};

export const sleepMs = sleep;
