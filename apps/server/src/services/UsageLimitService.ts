import {
  type ProviderConfig,
  type ProviderUsageLimitSnapshot,
  settleUsageLimitWindow,
  type UsageLimitSource,
  type UsageLimitsReport,
  type UsageLimitWindow,
  worstUsageLimitStatus,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { homedir } from "node:os";
import { join } from "node:path";
import { cursorAlias, resolveExecutable } from "../providers/catalog.ts";
import { buildProviderRuntime } from "../providers/adapterSupport.ts";
import { ServerConfig } from "../config.ts";
import * as EventBus from "./EventBus.ts";
import * as ProviderService from "./ProviderService.ts";
import { DEFAULT_LIMIT_PROBES, type LimitProbes } from "./usage/limits/limitProbes.ts";
import { type LimitProbeResult, mergeLimitWindows } from "./usage/limits/limitWindows.ts";
import { subscribeRateLimits } from "./usage/limits/rateLimitFeed.ts";

const PROBE_TTL_MS = 5 * 60_000;
const MIN_REFRESH_INTERVAL_MS = 15_000;
const PROBE_TIMEOUT_MS = 10_000;

export interface UsageLimitServiceOptions {
  readonly probes?: LimitProbes;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly resolveHomeDir?: (config: ProviderConfig, dataDir: string) => string | undefined;
}

interface UsageLimitServiceShape {
  readonly list: (options?: { readonly refresh?: boolean }) => Effect.Effect<UsageLimitsReport>;
  /** The readings already held. Never probes, so callers can't stall on a provider. */
  readonly cached: () => Effect.Effect<ReadonlyArray<ProviderUsageLimitSnapshot>>;
}

export class UsageLimitService extends Context.Service<UsageLimitService, UsageLimitServiceShape>()(
  "scuttle/server/UsageLimitService",
) {}

interface CachedLimits {
  readonly snapshot: ProviderUsageLimitSnapshot;
  readonly fetchedAtMs: number;
}

const defaultHomeDir = (config: ProviderConfig, dataDir: string): string | undefined => {
  try {
    const runtime = buildProviderRuntime(config.kind, config, dataDir);
    if (config.kind === "cursor") return runtime.env.GROK_HOME || join(homedir(), ".grok");
    return runtime.effectiveHomePath;
  } catch {
    return undefined;
  }
};

const settleSnapshot = (
  snapshot: ProviderUsageLimitSnapshot,
  nowMs: number,
): ProviderUsageLimitSnapshot => {
  const windows = snapshot.windows.map((window) => settleUsageLimitWindow(window, nowMs));

  return { ...snapshot, windows, status: worstUsageLimitStatus(windows) };
};

const snapshotFor = (
  config: ProviderConfig,
  windows: ReadonlyArray<UsageLimitWindow>,
  source: UsageLimitSource,
  nowMs: number,
  message?: string,
): ProviderUsageLimitSnapshot =>
  settleSnapshot(
    {
      providerId: config.id,
      providerKind: config.kind,
      providerName: config.name,
      status: "unavailable",
      source,
      windows,
      ...(message === undefined ? {} : { message }),
      updatedAt: new Date(nowMs).toISOString(),
    },
    nowMs,
  );

const failedProbe = (cause: unknown): LimitProbeResult => ({
  kind: "unavailable",
  message:
    cause instanceof Error && cause.name === "TimeoutError"
      ? "The provider took too long to report its limits."
      : "Could not read this provider's limits. Refresh to retry.",
});

export const layer = (options?: UsageLimitServiceOptions) =>
  Layer.effect(
    UsageLimitService,
    Effect.gen(function* () {
      const providers = yield* ProviderService.ProviderService;
      const eventBus = yield* EventBus.EventBus;
      const { dataDir } = yield* ServerConfig;
      const probes = options?.probes ?? DEFAULT_LIMIT_PROBES;
      const fetchFn = options?.fetch ?? fetch;
      const now = options?.now ?? Date.now;
      const resolveHomeDir = options?.resolveHomeDir ?? defaultHomeDir;
      const cache = new Map<string, CachedLimits>();
      const inflight = new Map<string, Promise<ProviderUsageLimitSnapshot>>();

      const runProbe = async (config: ProviderConfig): Promise<LimitProbeResult> => {
        const probe = probes[config.kind];
        if (probe === undefined) return { kind: "unavailable", message: "Not reported." };
        const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
        return probe({
          config,
          homeDir: resolveHomeDir(config, dataDir),
          fetch: fetchFn,
          nowMs: now(),
          signal,
        }).catch(failedProbe);
      };

      const store = (config: ProviderConfig, result: LimitProbeResult) => {
        const nowMs = now();
        const previous = cache.get(config.id)?.snapshot;
        const snapshot =
          result.kind === "windows"
            ? snapshotFor(config, result.windows, result.source, nowMs)
            : snapshotFor(
                config,
                previous?.windows ?? [],
                previous?.source ?? "probe",
                nowMs,
                result.message,
              );
        cache.set(config.id, { snapshot, fetchedAtMs: nowMs });
        return snapshot;
      };

      const probeOnce = (config: ProviderConfig): Promise<ProviderUsageLimitSnapshot> => {
        const running = inflight.get(config.id);
        if (running !== undefined) return running;
        const started = runProbe(config)
          .then((result) => store(config, result))
          .finally(() => inflight.delete(config.id));
        inflight.set(config.id, started);
        return started;
      };

      const readOrProbe = (config: ProviderConfig, refresh: boolean) => {
        const cached = cache.get(config.id);
        const maxAge = refresh ? MIN_REFRESH_INTERVAL_MS : PROBE_TTL_MS;
        if (cached !== undefined && now() - cached.fetchedAtMs < maxAge) {
          return Promise.resolve(cached.snapshot);
        }

        return probeOnce(config);
      };

      const list = Effect.fn("UsageLimitService.list")(function* (listOptions?: {
        readonly refresh?: boolean;
      }) {
        const refresh = listOptions?.refresh === true;
        const configs = (yield* providers.listSnapshots()).filter(
          (config) =>
            config.enabled &&
            probes[config.kind] !== undefined &&
            (config.kind !== "cursor" ||
              !cursorAlias(resolveExecutable(config.binaryPath, "grok"))),
        );
        const snapshots = yield* Effect.promise(() =>
          Promise.all(configs.map((config) => readOrProbe(config, refresh))),
        );
        const nowMs = now();

        return {
          providers: snapshots.map((snapshot) => settleSnapshot(snapshot, nowMs)),
          generatedAt: new Date(nowMs).toISOString(),
        };
      });

      const cached = () =>
        Effect.sync(() => {
          const nowMs = now();
          return [...cache.values()].map((entry) => settleSnapshot(entry.snapshot, nowMs));
        });

      const recordWindows = (config: ProviderConfig, windows: ReadonlyArray<UsageLimitWindow>) => {
        const nowMs = now();
        const previous = cache.get(config.id)?.snapshot.windows ?? [];
        const snapshot = snapshotFor(config, mergeLimitWindows(previous, windows), "stream", nowMs);
        cache.set(config.id, { snapshot, fetchedAtMs: nowMs });
        eventBus.publishSync({ kind: "usageLimits.updated", snapshot });
      };

      yield* Effect.acquireRelease(
        Effect.sync(() =>
          subscribeRateLimits((observation) => {
            recordWindows(observation.config, observation.windows);
          }),
        ),
        (unsubscribe) => Effect.sync(unsubscribe),
      );

      return { list, cached };
    }),
  );
