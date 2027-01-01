import { expect, it } from "bun:test";
import { windowsProcessMetrics, windowsTreeMetrics } from "../../src/providers/windowsKernel.ts";
import { makeSampler } from "../../src/services/resources/sampler.ts";
import { IS_WINDOWS } from "../support/platform.ts";
import { waitUntil } from "../support/wait.ts";

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const PARENT_SCRIPT = `
const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdio: ["ignore", "ignore", "ignore"],
  windowsHide: true,
});
console.log(child.pid);
setInterval(() => {}, 1000);
`;

it.skipIf(!IS_WINDOWS)("reads memory and CPU time for the current process", () => {
  const metrics = windowsProcessMetrics(process.pid);
  expect(metrics?.pid).toBe(process.pid);
  expect(metrics?.rssBytes ?? 0).toBeGreaterThan(1024 * 1024);
  expect(metrics?.cpuTimeMs ?? -1).toBeGreaterThanOrEqual(0);
});

it.skipIf(!IS_WINDOWS)("sums a parent and its child from one process tree", async () => {
  const parent = Bun.spawn([process.execPath, "-e", PARENT_SCRIPT], {
    stdout: "pipe",
    stderr: "ignore",
    windowsHide: true,
  });
  let childPid: number | null = null;
  try {
    const { value } = await parent.stdout.getReader().read();
    const spawned = Number(new TextDecoder().decode(value).trim());
    childPid = spawned;
    await waitUntil(() => windowsProcessMetrics(spawned) !== null);

    const metrics = windowsTreeMetrics([parent.pid]);
    expect(metrics.length).toBeGreaterThanOrEqual(2);
    expect(metrics.reduce((total, entry) => total + entry.rssBytes, 0)).toBeGreaterThan(0);
  } finally {
    parent.kill();
    await parent.exited;
    const pid = childPid;
    if (pid !== null && isAlive(pid)) {
      process.kill(pid);
      await waitUntil(() => !isAlive(pid));
    }
  }
});

it.skipIf(!IS_WINDOWS)("samples the preview tree without spawning a shell", async () => {
  const sampler = makeSampler(
    () => process.pid,
    () => 0,
  );
  const sample = await sampler.sample();
  expect(sample.preview).not.toBeNull();
  expect(sample.preview?.processes ?? 0).toBeGreaterThanOrEqual(1);
  expect(sample.preview?.rssBytes ?? 0).toBeGreaterThan(0);
});
