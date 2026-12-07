import type { HealthStatus } from "@scuttle/contracts";
import * as NodeOS from "node:os";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MachineHeartbeat } from "../cloud/MachineHeartbeat.ts";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";

class HealthCheckError extends Schema.TaggedError<HealthCheckError>()("HealthCheckError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Failed to compute Scuttle server health.";
  }
}

export class HealthService extends Context.Service<
  HealthService,
  {
    readonly check: () => Effect.Effect<HealthStatus, HealthCheckError>;
  }
>()("scuttle/server/HealthService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const sqlite = yield* Sqlite.SqliteDatabase;
  const heartbeat = yield* Effect.serviceOption(MachineHeartbeat);
  const startedAt = Date.now();

  const check = Effect.fn("HealthService.check")(function* () {
    const databaseReady = yield* sqlite
      .ping()
      .pipe(Effect.mapError((cause) => new HealthCheckError({ cause })));

    const wslDistro =
      process.platform === "linux" ? process.env.WSL_DISTRO_NAME?.trim() || undefined : undefined;

    const linkedEnvironment = Option.isSome(heartbeat) ? yield* heartbeat.value.current() : null;

    return {
      status: "ok" as const,
      service: "scuttle-server",
      version: config.version,
      uptimeMs: Math.max(0, Date.now() - startedAt),
      databaseReady,
      timestamp: new Date().toISOString(),
      platform: process.platform,
      hostname: NodeOS.hostname(),
      ...(linkedEnvironment !== null ? { linkedEnvironment } : {}),
      ...(wslDistro !== undefined ? { wslDistro } : {}),
    };
  });

  return HealthService.of({ check });
});

export const layer = Layer.effect(HealthService, make);
