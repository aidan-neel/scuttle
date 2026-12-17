import { describe, expect, it } from "bun:test";
import {
  EnvironmentId,
  EnvironmentUpdateRequestId,
  type LinkedEnvironment,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CloudSyncService } from "../../src/cloud/CloudSyncService.ts";
import {
  type CloudError,
  CloudRequestError,
  CloudSignedOutError,
  CloudUnavailableError,
} from "../../src/cloud/cloudErrors.ts";
import { MachineHeartbeat } from "../../src/cloud/MachineHeartbeat.ts";
import * as ServerConfig from "../../src/config.ts";
import * as FleetUpdateService from "../../src/services/FleetUpdateService.ts";
import { makeFakeUpdates, REPORT } from "../cloud/fakeUpdates.ts";

const environment = (id: string, patch: Partial<LinkedEnvironment> = {}): LinkedEnvironment => ({
  id: EnvironmentId.make(id),
  name: id,
  hostname: `${id}.local`,
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.2.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-10T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updates: { checkedAt: "2026-12-10T00:00:00.000Z", items: [] },
  ...patch,
});

const legacyEnvironment = (id: string, patch: Partial<LinkedEnvironment> = {}) => {
  const { updates: _updates, ...rest } = environment(id, patch);

  return rest;
};

const run = (
  input: {
    readonly list: Effect.Effect<ReadonlyArray<LinkedEnvironment>, CloudError>;
    readonly failFor?: ReadonlyArray<string>;
  },
  body: (input: {
    readonly fleet: FleetUpdateService.FleetUpdateService["Service"];
    readonly requested: ReadonlyArray<string>;
    readonly applyCalls: ReadonlyArray<string | undefined>;
  }) => Effect.Effect<void>,
) => {
  const requested: string[] = [];
  const updates = makeFakeUpdates();
  const unused = () => Effect.die("not used by this test");
  const cloud = Layer.succeed(
    CloudSyncService,
    CloudSyncService.of({
      status: unused,
      setSettingsSyncEnabled: unused,
      setTelemetryEnabled: unused,
      startSignIn: unused,
      pollSignIn: unused,
      signInWithPassword: unused,
      updateProfile: unused,
      changePassword: unused,
      signOut: unused,
      deleteAccount: unused,
      syncSettings: unused,
      approvePairing: unused,
      removeEnvironment: unused,
      listEnvironments: () => input.list.pipe(Effect.map((environments) => ({ environments }))),
      requestEnvironmentUpdate: (id) => {
        requested.push(id);
        if (input.failFor?.includes(id)) {
          return Effect.fail(new CloudRequestError({ status: 500, detail: "boom" }));
        }

        return Effect.succeed({
          request: {
            id: EnvironmentUpdateRequestId.make(`req-${id}`),
            requestedAt: "2026-12-10T00:00:00.000Z",
          },
        });
      },
    }),
  );
  const heartbeat = Layer.succeed(
    MachineHeartbeat,
    MachineHeartbeat.of({
      current: () => Effect.succeed({ id: EnvironmentId.make("env_self"), name: "self" }),
    }),
  );
  const layer = FleetUpdateService.layer.pipe(
    Layer.provide(ServerConfig.layer({ dbPath: ":memory:", version: "0.2.0" })),
    Layer.provide(updates.layer),
    Layer.provide(cloud),
    Layer.provide(heartbeat),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const fleet = yield* FleetUpdateService.FleetUpdateService;
      yield* body({ fleet, requested, applyCalls: updates.applyCalls });
    }).pipe(Effect.provide(layer)),
  );
};

describe("FleetUpdateService.overview", () => {
  it("lists the other linked machines next to the local report", async () => {
    const list = Effect.succeed([environment("env_self"), environment("env_a")]);

    await run({ list }, ({ fleet }) =>
      Effect.gen(function* () {
        const overview = yield* fleet.overview();
        expect(overview.local).toEqual(REPORT);
        expect(overview.installApp).toBe(false);
        expect(overview.remote).toEqual({ kind: "ready", environments: [environment("env_a")] });
      }),
    );
  });

  it("reports signed-out without a Connect session", async () => {
    await run({ list: Effect.fail(new CloudSignedOutError()) }, ({ fleet }) =>
      Effect.gen(function* () {
        expect((yield* fleet.overview()).remote).toEqual({ kind: "signed-out" });
      }),
    );
  });

  it("reports unavailable with the reason when Connect cannot be reached", async () => {
    const list = Effect.fail(new CloudUnavailableError({ cloudUrl: "https://cloud.test" }));

    await run({ list }, ({ fleet }) =>
      Effect.gen(function* () {
        const { remote } = yield* fleet.overview();
        expect(remote.kind).toBe("unavailable");
        expect(remote.kind === "unavailable" && remote.message).toContain("unreachable");
      }),
    );
  });
});

describe("FleetUpdateService.updateEverywhere", () => {
  it("updates locally first and requests updates only on other machines needing Scuttle", async () => {
    const pending = { checkedAt: "2026-12-10T00:00:00.000Z", items: REPORT.items };
    const providerOnly = {
      checkedAt: "2026-12-10T00:00:00.000Z",
      items: [
        {
          id: "provider:codex",
          kind: "provider" as const,
          name: "Codex",
          providerKind: "codex",
          currentVersion: "1.0.0",
          latestVersion: "1.1.0",
          state: "available" as const,
        },
      ],
    };
    const list = Effect.succeed([
      environment("env_self", { updates: pending }),
      environment("env_pending", { updates: pending }),
      environment("env_current", { scuttleVersion: "0.3.0" }),
      environment("env_provider_only", { scuttleVersion: "0.3.0", updates: providerOnly }),
      legacyEnvironment("env_old_build", { scuttleVersion: "0.0.9" }),
      environment("env_behind", { scuttleVersion: "0.1.0" }),
      environment("env_requested", {
        updates: pending,
        pendingUpdate: {
          id: EnvironmentUpdateRequestId.make("req-old"),
          requestedAt: "2026-12-10T00:00:00.000Z",
        },
      }),
    ]);

    await run({ list }, ({ fleet, requested, applyCalls }) =>
      Effect.gen(function* () {
        yield* fleet.updateEverywhere();
        expect(applyCalls).toEqual([undefined]);
        expect([...requested].sort()).toEqual(["env_behind", "env_old_build", "env_pending"]);
      }),
    );
  });

  it("keeps requesting the other machines after one request fails", async () => {
    const list = Effect.succeed([
      legacyEnvironment("env_a"),
      legacyEnvironment("env_b"),
      legacyEnvironment("env_c"),
    ]);

    await run({ list, failFor: ["env_a"] }, ({ fleet, requested }) =>
      Effect.gen(function* () {
        const overview = yield* fleet.updateEverywhere();
        expect([...requested].sort()).toEqual(["env_a", "env_b", "env_c"]);
        expect(overview.remote.kind).toBe("ready");
      }),
    );
  });
});

describe("FleetUpdateService.updateEnvironment", () => {
  it("requests an update only on the named linked machine", async () => {
    const list = Effect.succeed([environment("env_self"), environment("env_a")]);

    await run({ list }, ({ fleet, requested, applyCalls }) =>
      Effect.gen(function* () {
        const overview = yield* fleet.updateEnvironment("env_a");
        expect(requested).toEqual(["env_a"]);
        expect(applyCalls).toEqual([]);
        expect(overview.remote.kind).toBe("ready");
      }),
    );
  });

  it("starts the local update run for this machine or local", async () => {
    const list = Effect.succeed([environment("env_self"), environment("env_a")]);

    await run({ list }, ({ fleet, requested, applyCalls }) =>
      Effect.gen(function* () {
        yield* fleet.updateEnvironment("env_self");
        yield* fleet.updateEnvironment("local");
        expect(requested).toEqual([]);
        expect(applyCalls).toEqual([undefined, undefined]);
      }),
    );
  });

  it("returns the refreshed overview even when Connect rejects the request", async () => {
    const list = Effect.succeed([environment("env_self"), environment("env_a")]);

    await run({ list, failFor: ["env_a"] }, ({ fleet, requested }) =>
      Effect.gen(function* () {
        const overview = yield* fleet.updateEnvironment("env_a");
        expect(requested).toEqual(["env_a"]);
        expect(overview.remote.kind).toBe("ready");
      }),
    );
  });
});
