import * as NodeFS from "node:fs";

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

export const percentile = (values: readonly number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? Number.NaN;
};

export const summary = (values: readonly number[]) => ({
  median: Math.round(median(values) * 10) / 10,
  min: Math.round(Math.min(...values) * 10) / 10,
  max: Math.round(Math.max(...values) * 10) / 10,
  runs: values.length,
});

export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    const state = NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.[0];

    return state !== "Z";
  } catch {
    return false;
  }
};

const childPids = (parent: number): number[] =>
  NodeFS.readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        const stat = NodeFS.readFileSync(`/proc/${name}/stat`, "utf8");
        const ppid = Number.parseInt(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1] ?? "", 10);

        return ppid === parent ? [Number.parseInt(name, 10)] : [];
      } catch {
        return [];
      }
    });

export const descendants = (root: number): number[] => {
  const found: number[] = [];
  const queue = [root];

  while (queue.length > 0) {
    const kids = childPids(queue.shift()!);
    found.push(...kids);
    queue.push(...kids);
  }

  return found;
};

export const timed = async <T>(task: () => Promise<T>) => {
  const started = performance.now();
  const value = await task();

  return { value, ms: performance.now() - started };
};

export const healthPid = async (url: string): Promise<number | null> => {
  if (url.length === 0) return null;

  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(250) });
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("pid" in body)) return null;

    return typeof body.pid === "number" ? body.pid : null;
  } catch {
    return null;
  }
};

export const failedChecks = (results: Readonly<Record<string, unknown>>) => {
  const recoveries = [results.recoveryKillMs, results.recoveryHangMs];
  const unrecovered = recoveries.some(
    (result) =>
      typeof result === "object" &&
      result !== null &&
      "unrecovered" in result &&
      result.unrecovered !== 0,
  );
  const leak = results.browserLeak;
  const leakedBrowsers =
    typeof leak === "object" &&
    leak !== null &&
    "leakedAfterNextStart" in leak &&
    leak.leakedAfterNextStart !== 0;

  return [
    ...(unrecovered ? ["a backend did not recover"] : []),
    ...(leakedBrowsers ? ["Chromium leaked past the next server start"] : []),
    ...(results.leakedChildren !== 0 ? ["the bench left child processes running"] : []),
  ];
};
