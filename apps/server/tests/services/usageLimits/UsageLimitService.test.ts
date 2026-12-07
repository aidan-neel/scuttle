import { describe, expect, it } from "bun:test";
import {
  type ProviderSnapshot,
  type ServerPushEvent,
  UsageLimitsReport,
  type UsageLimitWindow,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../../src/config.ts";
import * as EventBus from "../../../src/services/EventBus.ts";
import * as ProviderService from "../../../src/services/ProviderService.ts";
import * as UsageLimitService from "../../../src/services/UsageLimitService.ts";
import type { LimitProbes } from "../../../src/services/usage/limits/limitProbes.ts";
import {
  type LimitProbeResult,
  makeLimitWindow,
} from "../../../src/services/usage/limits/limitWindows.ts";
import { reportRateLimits } from "../../../src/services/usage/limits/rateLimitFeed.ts";
import { handleUsageLimitApiRequest } from "../../../src/usageLimitRoutes.ts";

const START_MS = Date.parse("2026-12-07T18:00:00.000Z");

const provider = (
  id: string,
  kind: ProviderSnapshot["kind"],
  enabled = true,
): ProviderSnapshot => ({
  id: ProviderId.make(id),
  kind,
  name: id,
  enabled,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [],
  checkedAt: new Date(START_MS).toISOString(),
});

const fiveHour = (usedPercent: number): UsageLimitWindow =>
  makeLimitWindow({
    id: "five_hour",
    usedPercent,
    windowMinutes: 300,
    resetsAt: new Date(START_MS + 3_600_000).toISOString(),
  });

const sevenDay = (usedPercent: number): UsageLimitWindow =>
  makeLimitWindow({ id: "seven_day", usedPercent, windowMinutes: 10_080 });

const harness = (input: {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly probe: (kind: string) => Promise<LimitProbeResult>;
}) => {
  const clock = { now: START_MS };
  const calls: string[] = [];
  const events: ServerPushEvent[] = [];
  const counted = (kind: string) => async () => {
    calls.push(kind);
    return input.probe(kind);
  };
  const probes: LimitProbes = { claude: counted("claude"), codex: counted("codex") };
  const unused = () => Effect.die("unused");
  const providerLayer = Layer.succeed(ProviderService.ProviderService, {
    listSnapshots: () => Effect.succeed(input.providers),
    getConfig: unused,
    refreshAll: unused,
    refreshOne: unused,
    updateConfig: unused,
    createInstance: unused,
    deleteInstance: unused,
    listAcpRegistry: unused,
    getAcpRegistryIcon: unused,
    installAcpAgent: unused,
    upgradeAcpInstance: unused,
  });
  const serviceLayer = UsageLimitService.layer({
    probes,
    now: () => clock.now,
    resolveHomeDir: () => undefined,
  }).pipe(
    Layer.provide(ServerConfig.layer({ dbPath: ":memory:", seedCwdProject: false })),
    Layer.provide(providerLayer),
    Layer.provideMerge(EventBus.layer),
  );
  const run = <A>(
    body: (
      service: UsageLimitService.UsageLimitService["Service"],
    ) => Effect.Effect<A, never, UsageLimitService.UsageLimitService>,
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const bus = yield* EventBus.EventBus;
          bus.subscribe((event) => events.push(event));
          return yield* body(yield* UsageLimitService.UsageLimitService);
        }).pipe(Effect.provide(serviceLayer)),
      ),
    );

  return { clock, calls, events, run };
};

const windowsResult = (windows: ReadonlyArray<UsageLimitWindow>): LimitProbeResult => ({
  kind: "windows",
  source: "probe",
  windows,
});

describe("UsageLimitService", () => {
  it("lists only enabled providers that report limits", async () => {
    const { run, calls } = harness({
      providers: [
        provider("claude", "claude"),
        provider("codex", "codex", false),
        provider("oc", "opencode"),
      ],
      probe: async () => windowsResult([fiveHour(30)]),
    });
    const report = await run((service) => service.list());

    expect(report.providers.map((entry) => entry.providerId)).toEqual([ProviderId.make("claude")]);
    expect(calls).toEqual(["claude"]);
  });

  it("serves cached limits within the TTL and re-probes once stale", async () => {
    const { run, calls, clock } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => windowsResult([fiveHour(30)]),
    });
    await run((service) =>
      Effect.gen(function* () {
        yield* service.list();
        clock.now += 60_000;
        yield* service.list();
        yield* service.list({ refresh: true });
        clock.now += 5 * 60_000;
        yield* service.list();
      }),
    );

    expect(calls).toEqual(["claude", "claude", "claude"]);
  });

  it("probes once for concurrent requests", async () => {
    const { run, calls } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => windowsResult([fiveHour(30)]),
    });
    await run((service) =>
      Effect.all([service.list(), service.list()], { concurrency: "unbounded" }),
    );

    expect(calls).toEqual(["claude"]);
  });

  it("keeps the last good windows when a later probe fails", async () => {
    let fail = false;
    const { run, clock } = harness({
      providers: [provider("claude", "claude")],
      probe: async () =>
        fail ? { kind: "unavailable", message: "Rate limited." } : windowsResult([fiveHour(85)]),
    });
    const report = await run((service) =>
      Effect.gen(function* () {
        yield* service.list();
        fail = true;
        clock.now += 5 * 60_000;
        return yield* service.list();
      }),
    );

    expect(report.providers[0]).toMatchObject({ status: "warning", message: "Rate limited." });
    expect(report.providers[0]?.windows[0]?.usedPercent).toBe(85);
  });

  it("reports a thrown probe as unavailable instead of failing the request", async () => {
    const { run } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => {
        throw new Error("boom");
      },
    });
    const report = await run((service) => service.list());

    expect(report.providers[0]).toMatchObject({ status: "unavailable", windows: [] });
  });

  it("merges streamed readings and pushes an update event", async () => {
    const { run, events, calls } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => windowsResult([fiveHour(30), sevenDay(10)]),
    });
    const report = await run((service) =>
      Effect.gen(function* () {
        yield* service.list();
        reportRateLimits(provider("claude", "claude"), [fiveHour(97)]);
        return yield* service.list();
      }),
    );

    expect(calls).toEqual(["claude"]);
    expect(report.providers[0]?.windows.map((window) => window.usedPercent)).toEqual([97, 10]);
    expect(report.providers[0]?.source).toBe("stream");
    expect(events.map((event) => event.kind)).toEqual(["usageLimits.updated"]);
  });

  it("clears an exhausted window once its reset passes", async () => {
    const { run, clock } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => windowsResult([fiveHour(100)]),
    });
    const [before, after] = await run((service) =>
      Effect.gen(function* () {
        const first = yield* service.list();
        clock.now += 3_600_000;
        const second = yield* service.list();
        return [first, second] as const;
      }),
    );

    expect(before.providers[0]?.status).toBe("exhausted");
    expect(after.providers[0]?.status).toBe("ok");
  });

  it("serves the report from GET /api/usage/limits", async () => {
    const { run, calls } = harness({
      providers: [provider("claude", "claude")],
      probe: async () => windowsResult([fiveHour(40)]),
    });
    const response = await run(() =>
      handleUsageLimitApiRequest(
        new Request("http://scuttle.test/api/usage/limits?refresh=1"),
        new URL("http://scuttle.test/api/usage/limits?refresh=1"),
      ),
    );
    const body = Schema.decodeUnknownSync(UsageLimitsReport)(await response?.json());

    expect(body.providers[0]?.status).toBe("ok");
    expect(calls).toEqual(["claude"]);
  });
});
