import { makeWorkerSettings } from "./resources/workerSettings.ts";
import { ServerConfig } from "../config.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SqliteDatabase } from "../persistence/Sqlite.ts";
import { countActiveDelegations } from "./agent/agentWorkStore.ts";
import type { CdpBrowserEngine } from "./browser/CdpBrowserEngine.ts";
import { PreviewService } from "./PreviewService.ts";
import {
  classify,
  type Pressure,
  previewIdleLimit,
  type ResourceLimits,
  resourceLimits,
  workerBlock,
} from "./resources/policy.ts";
import {
  makeSampler,
  sampleInterval,
  type ResourceSample,
  type ResourceSampler,
} from "./resources/sampler.ts";

export const makeWatcher = (
  sampler: ResourceSampler,
  limits: ResourceLimits,
  previews: Pick<PreviewService["Service"], "reapIdle">,
  browser: Pick<CdpBrowserEngine, "recycle">,
) => {
  let memory: Pressure = "normal";
  let cpu: Pressure = "normal";
  let latest: ResourceSample | null = null;
  let unavailable = false;
  const status = Effect.fn("ResourceWatcherService.status")(function* () {
    return yield* Effect.sync(() => ({ memory, cpu, latest, limits, unavailable }));
  });
  const poll = Effect.fn("ResourceWatcherService.poll")(function* () {
    const sample = yield* Effect.tryPromise(() => sampler.sample()).pipe(Effect.result);
    if (sample._tag === "Failure") {
      if (!unavailable) yield* Effect.logWarning("Resource sampling failed", sample.failure);
      unavailable = true;
      yield* previews.reapIdle(Date.now() - previewIdleLimit(memory, limits));
      return;
    }
    unavailable = false;
    const next = sample.success;
    const previous = { memory, cpu };
    memory = classify(1 - next.available, memory, limits.memory);
    cpu = classify(next.cpuUsed, cpu, limits.cpu);
    latest = next;
    if (previous.memory !== memory || previous.cpu !== cpu) {
      const log = memory === "normal" && cpu === "normal" ? Effect.logInfo : Effect.logWarning;
      yield* log("Host resource pressure changed", { previous, memory, cpu, ...next });
    }
    const pid = next.browserPid;
    if (
      pid !== null &&
      (memory === "critical" || (next.preview?.rssBytes ?? 0) >= limits.previewRssBytes)
    ) {
      yield* Effect.logWarning("Recycling preview Chromium", {
        memory,
        pid,
        rssBytes: next.preview?.rssBytes,
      });
      yield* Effect.tryPromise(() => browser.recycle(pid)).pipe(
        Effect.catch((error) => Effect.logWarning("Chromium recycle failed", error)),
      );
    } else {
      yield* previews.reapIdle(next.sampledAt - previewIdleLimit(memory, limits));
    }
  });
  return {
    status,
    poll,
    pressure: () => ({ memory, cpu, cpuUsed: latest?.cpuUsed }),
    workerBlock: () => workerBlock(memory, cpu),
  };
};

export class ResourceWatcherService extends Context.Service<
  ResourceWatcherService,
  ReturnType<typeof makeWatcher> & ReturnType<typeof makeWorkerSettings>
>()("scuttle/server/ResourceWatcherService") {}

export const layer = (browser: CdpBrowserEngine, enabled: boolean) =>
  Layer.effect(
    ResourceWatcherService,
    Effect.gen(function* () {
      const { db } = yield* SqliteDatabase;
      const previews = yield* PreviewService;
      const limits = resourceLimits(process.env);
      const active = () => countActiveDelegations(db);
      const sampler: ResourceSampler =
        process.env.NODE_ENV === "test" || process.env.SCUTTLE_TEST_RESOURCE_FIXTURE === "1"
          ? {
              sample: () =>
                Promise.resolve({
                  sampledAt: Date.now(),
                  available: 1,
                  cpuUsed: 0,
                  activeWorkers: active(),
                  server: { rssBytes: process.memoryUsage.rss(), cpuPercent: 0 },
                  browserPid: null,
                  workers: null,
                  preview: null,
                }),
            }
          : makeSampler(() => browser.browserPid, active);
      const watcher = makeWatcher(sampler, limits, previews, browser);
      if (enabled) {
        yield* Effect.forkScoped(
          Effect.forever(
            Effect.gen(function* () {
              yield* watcher.poll();
              const { latest, memory, cpu, unavailable } = yield* watcher.status();
              const normal = !unavailable && memory === "normal" && cpu === "normal";
              yield* Effect.sleep(
                normal ? sampleInterval(latest, limits.intervalMs) : limits.intervalMs,
              );
            }),
          ),
        );
      }
      const config = yield* ServerConfig;
      return {
        ...watcher,
        ...makeWorkerSettings(db, config.limits.maxActiveWorkers, watcher.pressure),
      };
    }),
  );
