import { dlopen, FFIType, ptr } from "bun:ffi";

// Layouts and constants follow winnt.h, winbase.h and tlhelp32.h for 64-bit Windows.
const JOB_BASIC_ACCOUNTING = { infoClass: 1, bytes: 48, activeProcessesAt: 40 } as const;
const JOB_EXTENDED_LIMITS = { infoClass: 9, bytes: 144, limitFlagsAt: 16, priorityAt: 56 } as const;
const JOB_LIMIT_KILL_ON_CLOSE = 0x2000;
const JOB_LIMIT_PRIORITY_CLASS = 0x20;
const BELOW_NORMAL_PRIORITY_CLASS = 0x4000;
const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SYNCHRONIZE = 0x0010_0000;
const WAIT_TIMEOUT = 0x102;
const SNAPSHOT_PROCESSES = 0x2;
const PROCESS_ENTRY = { bytes: 568, pidAt: 8, parentPidAt: 32 } as const;
const PROCESS_MEMORY_COUNTERS = { bytes: 72, workingSetAt: 16 } as const;
const FILETIME_TICKS_PER_MS = 10_000n;
const FILETIME_UNIX_EPOCH_MS = 11_644_473_600_000n;
const TERMINATED_EXIT_CODE = 1;
const MAX_ADOPT_PASSES = 5;

type Handle = number | bigint;

const KERNEL_FUNCTIONS = {
  AssignProcessToJobObject: { args: ["i64", "i64"], returns: "i32" },
  CloseHandle: { args: ["i64"], returns: "i32" },
  CreateJobObjectW: { args: ["ptr", "ptr"], returns: FFIType.i64_fast },
  CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: FFIType.i64_fast },
  GetProcessTimes: { args: ["i64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
  K32GetProcessMemoryInfo: { args: ["i64", "ptr", "u32"], returns: "i32" },
  OpenProcess: { args: ["u32", "i32", "u32"], returns: FFIType.i64_fast },
  Process32FirstW: { args: ["i64", "ptr"], returns: "i32" },
  Process32NextW: { args: ["i64", "ptr"], returns: "i32" },
  QueryInformationJobObject: { args: ["i64", "i32", "ptr", "u32", "ptr"], returns: "i32" },
  SetInformationJobObject: { args: ["i64", "i32", "ptr", "u32"], returns: "i32" },
  TerminateJobObject: { args: ["i64", "u32"], returns: "i32" },
  TerminateProcess: { args: ["i64", "u32"], returns: "i32" },
  WaitForSingleObject: { args: ["i64", "u32"], returns: "u32" },
} as const;

const openKernel = () => dlopen("kernel32.dll", KERNEL_FUNCTIONS).symbols;

let kernel: ReturnType<typeof openKernel> | undefined;

const kernel32 = () => (kernel ??= openKernel());

const isOpen = (handle: Handle) => Number(handle) > 0;

const withProcess = <A>(pid: number, access: number, use: (process: Handle) => A): A | null => {
  const handle = kernel32().OpenProcess(access, 0, pid);
  if (!isOpen(handle)) return null;
  try {
    return use(handle);
  } finally {
    kernel32().CloseHandle(handle);
  }
};

// An exited process stays openable while anyone holds a handle to it.
const isRunning = (process: Handle) => kernel32().WaitForSingleObject(process, 0) === WAIT_TIMEOUT;

const processTimes = (process: Handle): BigUint64Array | null => {
  const times = new BigUint64Array(4);
  const [created, exited, kernelTime, userTime] = [0, 8, 16, 24].map((at) => ptr(times, at));
  if (!kernel32().GetProcessTimes(process, created!, exited!, kernelTime!, userTime!)) return null;

  return times;
};

const creationTime = (process: Handle): number | null => {
  const times = processTimes(process);
  if (!times) return null;
  return Number(times[0]! / FILETIME_TICKS_PER_MS - FILETIME_UNIX_EPOCH_MS);
};

/** When a running process started, in Unix milliseconds. Null once it has exited. */
export const windowsStartTime = (pid: number): number | null =>
  withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, (process) =>
    isRunning(process) ? creationTime(process) : null,
  );

const readChildren = (): ReadonlyMap<number, ReadonlyArray<number>> => {
  const children = new Map<number, number[]>();
  const snapshot = kernel32().CreateToolhelp32Snapshot(SNAPSHOT_PROCESSES, 0);
  if (!isOpen(snapshot)) return children;

  const entry = new DataView(new ArrayBuffer(PROCESS_ENTRY.bytes));
  entry.setUint32(0, PROCESS_ENTRY.bytes, true);
  try {
    let found = kernel32().Process32FirstW(snapshot, ptr(entry));
    while (found) {
      const parent = entry.getUint32(PROCESS_ENTRY.parentPidAt, true);
      const siblings = children.get(parent) ?? [];
      siblings.push(entry.getUint32(PROCESS_ENTRY.pidAt, true));
      children.set(parent, siblings);
      found = kernel32().Process32NextW(snapshot, ptr(entry));
    }
  } finally {
    kernel32().CloseHandle(snapshot);
  }
  return children;
};

export interface WindowsProcess {
  readonly pid: number;
  readonly startedAt: number;
}

/**
 * The process and every running descendant. Windows never clears a dead parent's pid from its
 * children, so a "child" older than its parent belongs to an earlier holder of that pid.
 */
export const windowsTree = (root: WindowsProcess): ReadonlyArray<WindowsProcess> => {
  const children = readChildren();
  const members = [root];
  const seen = new Set([root.pid]);
  for (const parent of members) {
    for (const pid of children.get(parent.pid) ?? []) {
      if (seen.has(pid)) continue;
      const startedAt = windowsStartTime(pid);
      if (startedAt === null || startedAt < parent.startedAt) continue;
      seen.add(pid);
      members.push({ pid, startedAt });
    }
  }
  return members;
};

export interface WindowsProcessMetrics {
  readonly pid: number;
  readonly rssBytes: number;
  readonly cpuTimeMs: number;
}

/** Working set and total CPU time of a running process, or null once it has exited. */
export const windowsProcessMetrics = (pid: number): WindowsProcessMetrics | null =>
  withProcess(pid, PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, (process) => {
    if (!isRunning(process)) return null;
    const counters = new DataView(new ArrayBuffer(PROCESS_MEMORY_COUNTERS.bytes));
    counters.setUint32(0, PROCESS_MEMORY_COUNTERS.bytes, true);
    if (!kernel32().K32GetProcessMemoryInfo(process, ptr(counters), PROCESS_MEMORY_COUNTERS.bytes))
      return null;
    const times = processTimes(process);
    if (!times) return null;
    return {
      pid,
      rssBytes: Number(counters.getBigUint64(PROCESS_MEMORY_COUNTERS.workingSetAt, true)),
      cpuTimeMs: Number((times[2]! + times[3]!) / FILETIME_TICKS_PER_MS),
    };
  });

/** Metrics for the living processes in the trees rooted at these pids, with each pid counted once. */
export const windowsTreeMetrics = (
  roots: ReadonlyArray<number>,
): ReadonlyArray<WindowsProcessMetrics> => {
  if (roots.length === 0) return [];
  const children = readChildren();
  const seen = new Set<number>();
  const living: number[] = [];
  for (const pid of roots) {
    if (seen.has(pid)) continue;
    const startedAt = windowsStartTime(pid);
    if (startedAt === null) continue;
    seen.add(pid);
    const members = [{ pid, startedAt }];
    for (const parent of members) {
      for (const child of children.get(parent.pid) ?? []) {
        if (seen.has(child)) continue;
        const childStartedAt = windowsStartTime(child);
        if (childStartedAt === null || childStartedAt < parent.startedAt) continue;
        seen.add(child);
        members.push({ pid: child, startedAt: childStartedAt });
      }
    }
    for (const member of members) living.push(member.pid);
  }
  const metrics: WindowsProcessMetrics[] = [];
  for (const pid of living) {
    const found = windowsProcessMetrics(pid);
    if (found) metrics.push(found);
  }
  return metrics;
};

/** Ends exactly this process: the pid is checked and ended through one handle, so it cannot be reused in between. */
export const terminateWindowsProcess = ({ pid, startedAt }: WindowsProcess): void => {
  withProcess(
    pid,
    PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE,
    (process) => {
      if (isRunning(process) && creationTime(process) === startedAt) {
        kernel32().TerminateProcess(process, TERMINATED_EXIT_CODE);
      }
    },
  );
};

export interface WindowsJob {
  readonly terminate: () => void;
  readonly activeProcesses: () => number;
  /**
   * Lets the processes still in the job run on. They end with the server all the same, because
   * libuv keeps every child it spawns, and so this job, inside a kill-on-close job of its own.
   */
  readonly release: () => void;
  readonly close: () => void;
}

const setJobLimits = (job: Handle, limitFlags: number): boolean => {
  const limits = new DataView(new ArrayBuffer(JOB_EXTENDED_LIMITS.bytes));
  limits.setUint32(JOB_EXTENDED_LIMITS.limitFlagsAt, limitFlags, true);
  limits.setUint32(JOB_EXTENDED_LIMITS.priorityAt, BELOW_NORMAL_PRIORITY_CLASS, true);
  const { infoClass, bytes } = JOB_EXTENDED_LIMITS;

  return kernel32().SetInformationJobObject(job, infoClass, ptr(limits), bytes) !== 0;
};

const assign = (job: Handle, pid: number): boolean =>
  withProcess(
    pid,
    PROCESS_TERMINATE | PROCESS_SET_QUOTA,
    (process) => kernel32().AssignProcessToJobObject(job, process) !== 0,
  ) === true;

// Children started before the job took their parent are outside it, so they are added by hand.
const adoptEarlyChildren = (job: Handle, rootPid: number) => {
  const startedAt = windowsStartTime(rootPid);
  if (startedAt === null) return;
  const adopted = new Set([rootPid]);
  for (let pass = 0; pass < MAX_ADOPT_PASSES; pass += 1) {
    const missing = windowsTree({ pid: rootPid, startedAt }).filter(({ pid }) => !adopted.has(pid));
    if (missing.length === 0) return;
    for (const { pid } of missing) {
      assign(job, pid);
      adopted.add(pid);
    }
  }
};

/**
 * Puts a process and everything it starts in a job that Windows ends when the server's handle
 * closes, however the server dies. The job also keeps them below normal priority, so a busy agent
 * does not starve the server. Null when the process already exited or cannot join a job.
 *
 * The job must not allow breakaway: Git Bash then starts every command outside it.
 */
export const openWindowsJob = (pid: number): WindowsJob | null => {
  const job = kernel32().CreateJobObjectW(null, null);
  if (!isOpen(job)) return null;
  if (!setJobLimits(job, JOB_LIMIT_KILL_ON_CLOSE | JOB_LIMIT_PRIORITY_CLASS) || !assign(job, pid)) {
    kernel32().CloseHandle(job);
    return null;
  }
  adoptEarlyChildren(job, pid);

  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    kernel32().CloseHandle(job);
  };
  return {
    terminate: () => {
      if (open) kernel32().TerminateJobObject(job, TERMINATED_EXIT_CODE);
    },
    activeProcesses: () => {
      if (!open) return 0;
      const { infoClass, bytes, activeProcessesAt } = JOB_BASIC_ACCOUNTING;
      const accounting = new DataView(new ArrayBuffer(bytes));
      const read = kernel32().QueryInformationJobObject(
        job,
        infoClass,
        ptr(accounting),
        bytes,
        null,
      );
      if (!read) throw new Error(`Could not count the processes in the job of pid ${pid}.`);
      return accounting.getUint32(activeProcessesAt, true);
    },
    release: () => {
      if (open) setJobLimits(job, 0);
      close();
    },
    close,
  };
};
