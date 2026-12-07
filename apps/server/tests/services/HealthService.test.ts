import { describe, expect, test } from "bun:test";
import * as NodeOS from "node:os";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MachineHeartbeat from "../../src/cloud/MachineHeartbeat.ts";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as HealthService from "../../src/services/HealthService.ts";

const testConfigLayer = ServerConfig.layer({
  dbPath: ":memory:",
  port: 0,
  version: "0.1.0-test",
});

const testLayer = HealthService.layer.pipe(
  Layer.provide(Sqlite.layer.pipe(Layer.provide(testConfigLayer))),
  Layer.provide(testConfigLayer),
);

const checkWith = (layer: Layer.Layer<HealthService.HealthService, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* HealthService.HealthService;
      return yield* service.check();
    }).pipe(Effect.provide(layer)),
  );

describe("HealthService", () => {
  test("reports databaseReady with in-memory SQLite", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* HealthService.HealthService;
        return yield* service.check();
      }).pipe(Effect.provide(testLayer)),
    );

    expect(result.status).toBe("ok");
    expect(result.service).toBe("scuttle-server");
    expect(result.version).toBe("0.1.0-test");
    expect(result.databaseReady).toBe(true);
    expect(result.uptimeMs).toBeGreaterThanOrEqual(0);
    expect(result).not.toHaveProperty("limits");
  });

  test("reports the host name and no linked environment without a heartbeat service", async () => {
    const result = await checkWith(testLayer);

    expect(result.hostname).toBe(NodeOS.hostname());
    expect(result).not.toHaveProperty("linkedEnvironment");
  });

  test("reports the linked environment once a heartbeat succeeded", async () => {
    const heartbeat = Layer.succeed(
      MachineHeartbeat.MachineHeartbeat,
      MachineHeartbeat.MachineHeartbeat.of({
        current: () => Effect.succeed({ id: EnvironmentId.make("env_abc"), name: "box-1" }),
      }),
    );
    const result = await checkWith(
      HealthService.layer.pipe(
        Layer.provide(heartbeat),
        Layer.provide(Sqlite.layer.pipe(Layer.provide(testConfigLayer))),
        Layer.provide(testConfigLayer),
      ),
    );

    expect(result.linkedEnvironment).toEqual({ id: EnvironmentId.make("env_abc"), name: "box-1" });
  });
});
