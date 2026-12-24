import type { execFile } from "node:child_process";

interface PosixProcess {
  readonly pid: number;
  readonly parentPid: number;
  readonly groupId: number;
  readonly startedAt: number;
}

export interface PosixTreeEnding {
  readonly rootPid: number;
  readonly graceMs: number;
  readonly limitMs: number;
}

/**
 * Finds and ends process trees with `ps`. The reaper runs this function's source text in a process
 * of its own, so its body may only use its parameter and globals.
 */
export const makePosixTrees = (runFile: typeof execFile) => {
  const POLL_MS = 100;
  // `ps` prints whole seconds, and Linux derives them from a boot time that clock changes move.
  const START_TOLERANCE_MS = 2_000;

  const parseRow = (line: string): PosixProcess | null => {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (row === null || row[4]!.startsWith("Z")) return null;
    const startedAt = Date.parse(`${row[5]} UTC`);
    if (Number.isNaN(startedAt)) return null;
    return {
      pid: Number(row[1]),
      parentPid: Number(row[2]),
      groupId: Number(row[3]),
      startedAt,
    };
  };

  const readProcesses = () =>
    new Promise<ReadonlyArray<PosixProcess>>((resolve, reject) => {
      runFile(
        "ps",
        ["-axo", "pid=,ppid=,pgid=,stat=,lstart="],
        { env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, maxBuffer: 16 * 1024 ** 2 },
        (error, stdout) => {
          if (error) reject(error);
          else resolve(stdout.split("\n").flatMap((line) => parseRow(line) ?? []));
        },
      );
    });

  const sameStart = (left: number, right: number) => Math.abs(left - right) <= START_TOLERANCE_MS;

  const signal = (pid: number, name: NodeJS.Signals) => {
    try {
      process.kill(pid, name);
    } catch {
      // It exited since the process table was read.
    }
  };

  /**
   * Reads the tree's running members. Members stay known once seen, because a child whose parent
   * exits is handed to init and can no longer be reached from the root.
   */
  const makeTreeReader = (rootPid: number) => {
    const known = new Map<number, number>();
    let started = false;
    return async (): Promise<ReadonlyArray<number>> => {
      const processes = await readProcesses();
      const running = new Map(processes.map((entry) => [entry.pid, entry]));
      const isMember = ({ pid, startedAt }: PosixProcess) => {
        const seenStart = known.get(pid);
        return seenStart !== undefined && sameStart(seenStart, startedAt);
      };
      const root = running.get(rootPid);
      if (!started && root) known.set(rootPid, root.startedAt);
      started = true;

      let grew = true;
      while (grew) {
        grew = false;
        for (const entry of processes) {
          if (isMember(entry)) continue;
          const parent = running.get(entry.parentPid);
          if (entry.groupId !== rootPid && !(parent && isMember(parent))) continue;
          known.set(entry.pid, entry.startedAt);
          grew = true;
        }
      }
      return processes.filter(isMember).map(({ pid }) => pid);
    };
  };

  /** Asks the tree to stop, kills what is left after the grace period, and says whether it is gone. */
  const endTree = async ({ rootPid, graceMs, limitMs }: PosixTreeEnding): Promise<boolean> => {
    const readMembers = makeTreeReader(rootPid);
    const startedAt = Date.now();
    let members: ReadonlyArray<number>;
    try {
      members = await readMembers();
    } catch {
      // Minimal images ship no usable `ps`. The provider still leads its own process group.
      signal(-rootPid, "SIGKILL");
      return true;
    }
    for (const pid of members) signal(pid, "SIGTERM");
    while (members.length > 0) {
      if (Date.now() - startedAt >= limitMs) return false;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      members = await readMembers();
      if (Date.now() - startedAt < graceMs) continue;
      for (const pid of members) signal(pid, "SIGKILL");
    }
    return true;
  };

  const startTime = async (pid: number): Promise<number | null> =>
    (await readProcesses()).find((entry) => entry.pid === pid)?.startedAt ?? null;

  return { endTree, startTime, sameStart };
};
