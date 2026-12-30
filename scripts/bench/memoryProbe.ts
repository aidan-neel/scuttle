import * as NodeFS from "node:fs";
import type { CdpPageHandle } from "../../apps/server/src/services/browser/CdpBrowserEngine.ts";
import { asArray, asNumber, asRecord } from "../e2e/json.ts";

const MB = 1024 * 1024;

export interface MemorySample {
  readonly step: string;
  readonly heapMb: number;
  readonly nodes: number;
  readonly listeners: number;
  readonly rendererMb: number;
  readonly gpuMb: number;
  readonly serverMb: number;
  /** Highest renderer plus GPU use seen since the previous sample. */
  readonly peakMb: number;
}

/** Memory only this process holds; shared libraries would count less the more Chromiums run. */
const privateMb = (pid: number): number => {
  try {
    const rollup = NodeFS.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    return (
      ["Private_Dirty", "Private_Clean", "Swap"].reduce(
        (sum, field) =>
          sum + Number(new RegExp(`^${field}:\\s+(\\d+)`, "m").exec(rollup)?.[1] ?? 0),
        0,
      ) / 1024
    );
  } catch {
    return 0;
  }
};

export const childrenOf = (pid: number): ReadonlyArray<number> => {
  const found: number[] = [];
  for (const entry of NodeFS.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = NodeFS.readFileSync(`/proc/${entry}/stat`, "utf8");
      if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === pid)
        found.push(Number(entry));
    } catch {
      continue;
    }
  }
  return found;
};

const descendants = (pid: number): ReadonlyArray<number> =>
  childrenOf(pid).flatMap((child) => [child, ...descendants(child)]);

const chromiumMb = (rootPid: number, type: string): number =>
  descendants(rootPid)
    .filter((pid) => commandOf(pid).includes(`--type=${type}`))
    .reduce((sum, pid) => sum + privateMb(pid), 0);

export const commandOf = (pid: number): string => {
  try {
    return NodeFS.readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
  } catch {
    return "";
  }
};

export const pageMb = (browserPid: number): number =>
  chromiumMb(browserPid, "renderer") + chromiumMb(browserPid, "gpu-process");

const round = (value: number) => Math.round(value * 10) / 10;

export const sampleMemory = async (
  step: string,
  handle: CdpPageHandle,
  browserPid: number,
  serverPid: number,
  peakMb: number,
): Promise<MemorySample> => {
  const { cdp } = handle;
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("Performance.enable");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const values = new Map(
    asArray(metrics, "metrics").map((raw) => {
      const metric = asRecord(raw, "metric");
      return [String(metric["name"]), asNumber(metric["value"], "value")] as const;
    }),
  );
  return {
    step,
    heapMb: round((values.get("JSHeapUsedSize") ?? 0) / MB),
    nodes: values.get("Nodes") ?? 0,
    listeners: values.get("JSEventListeners") ?? 0,
    rendererMb: round(chromiumMb(browserPid, "renderer")),
    gpuMb: round(chromiumMb(browserPid, "gpu-process")),
    serverMb: round(privateMb(serverPid)),
    peakMb: round(peakMb),
  };
};
