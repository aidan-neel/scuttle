import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import * as os from "node:os";
import { promisify } from "node:util";
import * as Schema from "effect/Schema";
import { workerPids } from "../../providers/workerProcesses.ts";
import { windowsTreeMetrics } from "../../providers/windowsKernel.ts";

const run = promisify(execFile);
const options = { timeout: 4000, maxBuffer: 4 * 1024 ** 2, windowsHide: true };

const decodeRow = Schema.decodeUnknownOption(
  Schema.Tuple([
    Schema.FiniteFromString,
    Schema.FiniteFromString,
    Schema.FiniteFromString,
    Schema.FiniteFromString,
  ]),
);

export const parseProcessTable = (output: string) => {
  const children = new Map<number, number[]>();
  const usage = new Map<number, ProcessUsage>();
  for (const line of output.split("\n")) {
    const row = decodeRow(line.trim().split(/\s+/));
    if (row._tag === "None") continue;
    const [pid, parent, kib, cpuPercent] = row.value;
    usage.set(pid, { rssBytes: kib * 1024, cpuPercent });
    const list = children.get(parent) ?? [];
    list.push(pid);
    children.set(parent, list);
  }
  return (roots: readonly number[]) => {
    const seen = new Set(roots);
    let rssBytes = 0;
    let cpuPercent = 0;
    let processes = 0;
    for (const pid of seen) {
      const entry = usage.get(pid);
      if (!entry) continue;
      processes++;
      rssBytes += entry.rssBytes;
      cpuPercent += entry.cpuPercent;
      for (const child of children.get(pid) ?? []) seen.add(child);
    }
    return { rssBytes, cpuPercent, processes };
  };
};

const processTable = async () => {
  const result = await run("ps", ["-axo", "pid=,ppid=,rss=,pcpu="], {
    ...options,
    env: { ...process.env, LC_ALL: "C" },
  });
  return result.stdout;
};

const availableRatio = async () => {
  if (process.platform === "darwin") {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile("/usr/bin/memory_pressure", ["-Q"], options, (error, output) => {
        if (error && !output) reject(error);
        else resolve(output);
      });
    });
    const free = /free percentage:\s*(\d+)%/.exec(stdout)?.[1];
    if (!free) throw new Error("Missing macOS memory pressure reading");
    return Number(free) / 100;
  }
  if (process.platform === "linux") {
    const available = /^MemAvailable:\s*(\d+) kB/m.exec(
      await readFile("/proc/meminfo", "utf8"),
    )?.[1];
    if (available) return (Number(available) * 1024) / os.totalmem();
  }
  return os.freemem() / os.totalmem();
};

const cpuTimes = () =>
  os.cpus().reduce(
    ({ idle, total }, { times }) => ({
      idle: idle + times.idle,
      total: total + times.idle + times.user + times.nice + times.sys + times.irq,
    }),
    { idle: 0, total: 0 },
  );

export interface ResourceSampler {
  readonly sample: () => Promise<ResourceSample>;
}

type ProcessUsage = { readonly rssBytes: number; readonly cpuPercent: number };
type TreeUsage = ProcessUsage & { readonly processes: number };

export interface ResourceSample {
  readonly sampledAt: number;
  readonly available: number;
  readonly cpuUsed: number;
  readonly activeWorkers: number;
  readonly server: ProcessUsage;
  readonly browserPid: number | null;
  readonly preview: TreeUsage | null;
  readonly workers: TreeUsage | null;
}

export const sampleInterval = (sample: ResourceSample | null, interval: number) =>
  sample && sample.activeWorkers === 0 && sample.browserPid === null && !sample.workers?.processes
    ? Math.max(interval, 60_000)
    : interval;

const sampleWindowsTrees = (
  previewRoots: readonly number[],
  workerRoots: readonly number[],
  previousCpuTimes: ReadonlyMap<number, number>,
  elapsedMs: number,
) => {
  const currentCpuTimes = new Map<number, number>();
  const summarize = (roots: readonly number[]): TreeUsage => {
    const metrics = roots.length === 0 ? [] : windowsTreeMetrics(roots);
    let rssBytes = 0;
    let cpuPercent = 0;
    for (const { pid, rssBytes: rss, cpuTimeMs } of metrics) {
      rssBytes += rss;
      currentCpuTimes.set(pid, cpuTimeMs);
      const before = previousCpuTimes.get(pid);
      if (before !== undefined && elapsedMs > 0) {
        cpuPercent += Math.max(0, ((cpuTimeMs - before) / elapsedMs) * 100);
      }
    }
    return { rssBytes, cpuPercent, processes: metrics.length };
  };
  const preview = summarize(previewRoots);
  const workers = summarize(workerRoots);
  return { preview, workers, cpuTimes: currentCpuTimes };
};

export const makeSampler = (
  browserPid: () => number | null,
  activeWorkers: () => number,
): ResourceSampler => {
  let previous: ReturnType<typeof cpuTimes> | null = null;
  let server = process.cpuUsage();
  let time = performance.now();
  const previousCpuTimes = new Map<number, number>();
  let previousSampledAt: number | null = null;
  return {
    sample: async () => {
      const pid = browserPid();
      const workers = workerPids();
      const windows = process.platform === "win32";
      const [available, table] = await Promise.all([
        availableRatio(),
        !windows && (pid !== null || workers.length) ? processTable().catch(() => null) : "",
      ]);
      const sampledAt = Date.now();
      let preview: TreeUsage | null;
      let workerTrees: TreeUsage | null;
      if (windows) {
        const elapsedMs =
          previousSampledAt === null ? 0 : Math.max(0, sampledAt - previousSampledAt);
        const sampled = sampleWindowsTrees(
          pid === null ? [] : [pid],
          workers,
          previousCpuTimes,
          elapsedMs,
        );
        preview = sampled.preview;
        workerTrees = sampled.workers;
        previousCpuTimes.clear();
        for (const [observedPid, cpuTimeMs] of sampled.cpuTimes) {
          previousCpuTimes.set(observedPid, cpuTimeMs);
        }
        previousSampledAt = sampledAt;
      } else {
        const trees = table === null ? null : parseProcessTable(table);
        preview = trees?.(pid === null ? [] : [pid]) ?? null;
        workerTrees = trees?.(workers) ?? null;
      }
      const next = cpuTimes();
      const total = previous ? next.total - previous.total : 0;
      const cpuUsed = previous && total > 0 ? 1 - (next.idle - previous.idle) / total : 0;
      previous = next;
      const usage = process.cpuUsage();
      const now = performance.now();
      const cpuPercent =
        (usage.user + usage.system - server.user - server.system) / Math.max(1, now - time) / 10;
      server = usage;
      time = now;
      return {
        sampledAt,
        available,
        cpuUsed,
        activeWorkers: activeWorkers(),
        server: { rssBytes: process.memoryUsage.rss(), cpuPercent },
        browserPid: pid,
        preview,
        workers: workerTrees,
      };
    },
  };
};
