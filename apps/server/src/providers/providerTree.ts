import { execFile } from "node:child_process";
import * as NodeOS from "node:os";
import type { Subprocess } from "bun";
import { unwatchWithReaper, watchWithReaper } from "./posixReaper.ts";
import { makePosixTrees } from "./posixTree.ts";
import { FORCE_KILL_GRACE_MS, TREE_END_LIMIT_MS } from "./processTermination.ts";
import { killProcessTree } from "./processTree.ts";
import {
  openWindowsJob,
  terminateWindowsProcess,
  type WindowsJob,
  type WindowsProcess,
  windowsStartTime,
  windowsTree,
} from "./windowsKernel.ts";

const POLL_MS = 25;
const AGENT_NICENESS = 5;
const MAX_NICENESS = 19;
const IS_WINDOWS = process.platform === "win32";

const posixTrees = makePosixTrees(execFile);

/** A pid alone can be reused, so it only names a process together with when that process started. */
export interface ProcessIdentity {
  readonly pid: number;
  readonly startedAt: number;
}

/** When a running process started, in Unix milliseconds. Null once it has exited. */
export const processStartTime = async (pid: number): Promise<number | null> =>
  IS_WINDOWS ? windowsStartTime(pid) : posixTrees.startTime(pid);

export const isSameProcess = async ({ pid, startedAt }: ProcessIdentity): Promise<boolean> => {
  const current = await processStartTime(pid);
  if (current === null) return false;
  return IS_WINDOWS ? current === startedAt : posixTrees.sameStart(current, startedAt);
};

const waitUntil = async (done: () => boolean): Promise<boolean> => {
  const deadline = Date.now() + TREE_END_LIMIT_MS;
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await Bun.sleep(POLL_MS);
  }
  return true;
};

const endWindowsTree = (root: WindowsProcess): Promise<boolean> => {
  const known = new Map<number, WindowsProcess>([[root.pid, root]]);
  return waitUntil(() => {
    for (const member of [...known.values()].flatMap(windowsTree)) known.set(member.pid, member);
    const running = [...known.values()].filter(
      ({ pid, startedAt }) => windowsStartTime(pid) === startedAt,
    );
    for (const member of running) terminateWindowsProcess(member);
    return running.length === 0;
  });
};

const endPosixTree = (rootPid: number): Promise<boolean> =>
  posixTrees.endTree({ rootPid, graceMs: FORCE_KILL_GRACE_MS, limitMs: TREE_END_LIMIT_MS });

/**
 * Ends the tree of a provider process an earlier server left behind, and says whether it is gone.
 * A pid that now belongs to another process is left alone.
 */
export const endLeftoverTree = async (identity: ProcessIdentity): Promise<boolean> => {
  if (!(await isSameProcess(identity))) return true;
  return IS_WINDOWS ? endWindowsTree(identity) : endPosixTree(identity.pid);
};

export interface ProviderTree {
  readonly pid: number;
  /** Ends every process in the tree. Resolves to whether they are all gone, and never rejects. */
  readonly stop: () => Promise<boolean>;
  /** Resolves once the provider exited by itself or `stop` ended the whole tree. */
  readonly ended: Promise<void>;
}

/** Reports a started provider process to whoever owns its session. */
export type OnProviderStarted = (tree: ProviderTree) => void;

interface TreeControl {
  readonly end: () => Promise<boolean>;
  /** Stops tying the tree to the server. Runs once the provider itself is gone. */
  readonly release: () => void;
}

const warn = (message: string, error: unknown) =>
  console.warn(`[scuttle] ${message}: ${error instanceof Error ? error.message : String(error)}`);

const tryOpenJob = (pid: number): WindowsJob | null => {
  try {
    return openWindowsJob(pid);
  } catch (error) {
    warn(`Provider process ${pid} has no job object, so taskkill ends it instead`, error);
    return null;
  }
};

const controlWindowsTree = (proc: Subprocess): TreeControl => {
  const job = tryOpenJob(proc.pid);
  if (job === null) {
    return {
      end: () => {
        killProcessTree(proc, "SIGKILL");
        return waitUntil(() => proc.exitCode !== null || proc.signalCode !== null);
      },
      release: () => {},
    };
  }

  return {
    end: async () => {
      job.terminate();
      const gone = await waitUntil(() => job.activeProcesses() === 0);
      if (gone) job.close();
      return gone;
    },
    release: job.release,
  };
};

// Everything the provider starts inherits this, so a busy agent does not starve the server.
const lowerPosixPriority = (pid: number) => {
  try {
    NodeOS.setPriority(pid, Math.min(MAX_NICENESS, NodeOS.getPriority() + AGENT_NICENESS));
  } catch (error) {
    warn(`Provider process ${pid} keeps the server's priority`, error);
  }
};

const controlPosixTree = ({ pid }: Subprocess): TreeControl => {
  lowerPosixPriority(pid);
  watchWithReaper(pid);
  return {
    end: async () => {
      const gone = await endPosixTree(pid);
      if (gone) unwatchWithReaper(pid);
      return gone;
    },
    release: () => unwatchWithReaper(pid),
  };
};

export interface SuperviseProviderOptions {
  readonly killTreeOnExit?: boolean | undefined;
}

/**
 * Ties a freshly spawned provider process and everything it starts to this server: `stop` ends the
 * whole tree, and so does the server's own death. When the provider exits by itself, processes it
 * detached on purpose are let go unless `killTreeOnExit` is set. On POSIX the process must be
 * spawned `detached`.
 */
export const superviseProvider = (
  proc: Subprocess,
  options?: SuperviseProviderOptions,
): ProviderTree => {
  const control = IS_WINDOWS ? controlWindowsTree(proc) : controlPosixTree(proc);
  const ended = Promise.withResolvers<void>();
  let hasEnded = false;
  let stopping: Promise<boolean> | undefined;

  const finish = () => {
    hasEnded = true;
    ended.resolve();
  };
  const endTree = async (): Promise<boolean> => {
    try {
      const gone = await control.end();
      if (gone) finish();
      return gone;
    } catch (error) {
      warn(`Could not end the provider process tree of pid ${proc.pid}`, error);
      return false;
    } finally {
      stopping = undefined;
    }
  };

  let stopRequested = false;
  void proc.exited.then(() => {
    if (stopRequested) return;
    if (options?.killTreeOnExit) {
      stopRequested = true;
      void (stopping ??= endTree()).then((gone) => {
        if (gone) return;
        control.release();
        finish();
      });
      return;
    }
    control.release();
    finish();
  });
  return {
    pid: proc.pid,
    ended: ended.promise,
    stop: () => {
      if (hasEnded) return Promise.resolve(true);
      stopRequested = true;
      return (stopping ??= endTree());
    },
  };
};
