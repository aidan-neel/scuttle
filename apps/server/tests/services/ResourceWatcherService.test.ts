import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { makeWorkerSlots } from "../../src/services/agent/agentWorkerSlots.ts";
import { isIdle } from "../../src/services/browser/previewTabSession.ts";
import { makeWatcher } from "../../src/services/ResourceWatcherService.ts";
import { previewIdleLimit, resourceLimits } from "../../src/services/resources/policy.ts";
import { parseProcessTable, type ResourceSample } from "../../src/services/resources/sampler.ts";

const limits = resourceLimits({});
const fixture = () => {
  const recycled: number[] = [];
  const cutoffs: number[] = [];
  const logs: string[] = [];
  const sample: ResourceSample = {
    sampledAt: 1_000_000,
    available: 0.5,
    cpuUsed: 0.2,
    activeWorkers: 2,
    server: { rssBytes: 100, cpuPercent: 12 },
    browserPid: null,
    preview: null,
    workers: null,
  };
  const watcher = makeWatcher(
    { sample: async () => ({ ...sample }) },
    limits,
    {
      reapIdle: (cutoff) =>
        Effect.sync(() => {
          cutoffs.push(cutoff);
        }),
    },
    {
      recycle: async (pid) => {
        recycled.push(pid);
      },
    },
  );
  const logger = Logger.layer([
    Logger.make(({ logLevel }) => {
      logs.push(logLevel);
    }),
  ]);
  const poll = async (update: Partial<ResourceSample> = {}) => {
    Object.assign(sample, update);
    await Effect.runPromise(watcher.poll().pipe(Effect.provide(logger)));
    return Effect.runSync(watcher.status());
  };
  return { poll, logs, recycled, cutoffs, watcher };
};

test("warns once per memory transition and holds each threshold until recovery", async () => {
  const { poll, logs } = fixture();
  expect((await poll()).memory).toBe("normal");
  expect((await poll({ available: 0.2 })).memory).toBe("warning");
  expect((await poll({ available: 0.23 })).memory).toBe("warning");
  expect((await poll({ available: 0.12 })).memory).toBe("critical");
  expect((await poll({ available: 0.15 })).memory).toBe("critical");
  expect((await poll({ available: 0.2 })).memory).toBe("warning");
  expect((await poll({ available: 0.23 })).memory).toBe("warning");
  expect((await poll({ available: 0.24 })).memory).toBe("normal");
  expect(logs).toEqual(["Warn", "Warn", "Warn", "Info"]);
});

test("keeps recent or navigating tabs and expires a tab at its idle deadline", () => {
  expect(isIdle({ lastUsedAt: 501, loading: false }, 500)).toBe(false);
  expect(isIdle({ lastUsedAt: 500, loading: true }, 500)).toBe(false);
  expect(isIdle({ lastUsedAt: 500, loading: false }, 500)).toBe(true);
});

test("sweeps idle tabs and recycles the sampled browser on tree RSS or critical memory", async () => {
  const { poll, cutoffs, recycled } = fixture();
  const preview = { rssBytes: limits.previewRssBytes - 1, processes: 3, cpuPercent: 5 };
  await poll({ browserPid: 42, preview });
  expect(cutoffs).toEqual([100_000]);
  expect(recycled).toEqual([]);
  await poll({ preview: { ...preview, rssBytes: limits.previewRssBytes } });
  await poll({ browserPid: 43, preview: null, available: 0.12 });
  await poll({ browserPid: null });
  expect(recycled).toEqual([42, 43]);
});

test("closes unused preview tabs sooner while memory is short", async () => {
  const { poll, cutoffs } = fixture();
  await poll({ available: 0.12 });
  await poll({ available: 0.5 });
  expect(cutoffs).toEqual([1_000_000 - 3 * 60_000, 1_000_000 - 15 * 60_000]);
  const short = resourceLimits({ SCUTTLE_PREVIEW_IDLE_MINUTES: "2" });
  expect(previewIdleLimit("warning", short)).toBe(120_000);
});

test("critical pressure queues claims through the recovery margin and grants one idle fallback", async () => {
  const { poll, watcher } = fixture();
  using db = new Database(":memory:");
  db.run(
    "CREATE TABLE agent_delegations (parent_thread_id TEXT, status TEXT, environment_id TEXT, child_thread_id TEXT, held_turn_id TEXT); CREATE TABLE turns (id TEXT, thread_id TEXT, seq INTEGER)",
  );
  const parent = ThreadId.make("lead");
  let now = 0;
  const slots = makeWorkerSlots(
    db,
    () => 2,
    watcher.workerBlock,
    () => now,
  );
  await poll({ available: 0.12 });
  expect(
    await Effect.runPromise(slots.withSlot(parent, (slot) => Effect.succeed(slot.reason))),
  ).toBe("memory");
  expect(
    await Effect.runPromise(
      slots.withSlots(parent, [1, 2], (claims) => Effect.succeed(claims.map((c) => c.slot.reason))),
    ),
  ).toEqual(["memory", "memory"]);
  await expect(Effect.runPromise(slots.requireFree(parent))).rejects.toThrow("memory pressure");
  expect(slots.admission(parent)).toBe("memory");
  now = 120000;
  expect(slots.admission(parent)).toBe("fallback");
  expect(slots.admission(parent)).toBe("memory");
  db.run("INSERT INTO agent_delegations(parent_thread_id, status) VALUES ('lead', 'running')");
  now += 120000;
  expect(slots.admission(parent)).toBe("memory");
  await poll({ available: 0.5, cpuUsed: 0.98 });
  await poll({ cpuUsed: 0.94 });
  expect(slots.admission(parent)).toBe("cpu");
  await poll({ cpuUsed: 0.8 });
  expect(slots.admission(parent)).toBeNull();
});

test("sums descendants once, excluding unrelated and malformed rows", () => {
  expect(
    parseProcessTable(" 2 1 200 1.5\n4 3 50 2\n3 2 100 3\n5 1 50 5\n6 2 bad 1")([2, 3]),
  ).toEqual({ rssBytes: 350 * 1024, cpuPercent: 6.5, processes: 3 });
});

test("preview overrides are positive bounded integers", () => {
  expect(limits.previewRssBytes).toBe(1024 * 1024 ** 2);
  expect(
    resourceLimits({ SCUTTLE_PREVIEW_IDLE_MINUTES: "2", SCUTTLE_PREVIEW_MAX_RSS_MB: "500" }),
  ).toMatchObject({ previewIdleMs: 120_000, previewRssBytes: 500 * 1024 ** 2 });
  expect(() => resourceLimits({ SCUTTLE_PREVIEW_IDLE_MINUTES: "0" })).toThrow();
});
