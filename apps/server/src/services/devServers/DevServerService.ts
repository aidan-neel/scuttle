import type {
  DevServerLogs,
  DevServerSnapshot,
  StartDevServerRequest,
  StartDevServerResult,
} from "@scuttle/contracts";
import type { DevServerId, ProjectId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as EventBus from "../EventBus.ts";
import { createDevServerRuntime, DevServerFailure } from "./devServerRuntime.ts";

export const DevServerErrorReason = Schema.Literals(["invalid", "not-found", "limit", "spawn"]);
export type DevServerErrorReason = typeof DevServerErrorReason.Type;

export class DevServerError extends Schema.TaggedError<DevServerError>()("DevServerError", {
  reason: DevServerErrorReason,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface DevServerListFilter {
  readonly projectId?: ProjectId;
}

/** The one registry of dev servers this Scuttle server runs, independent of any provider turn. */
export class DevServerService extends Context.Service<
  DevServerService,
  {
    readonly start: (
      input: StartDevServerRequest,
    ) => Effect.Effect<StartDevServerResult, DevServerError>;
    readonly list: (
      filter?: DevServerListFilter,
    ) => Effect.Effect<ReadonlyArray<DevServerSnapshot>>;
    readonly get: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly stop: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly restart: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly logs: (id: DevServerId, tail?: number) => Effect.Effect<DevServerLogs, DevServerError>;
  }
>()("scuttle/server/DevServerService") {}

export interface DevServerServiceOptions {
  readonly maxServers?: number;
  readonly readyTimeoutMs?: number;
  readonly stopGraceMs?: number;
  readonly startWaitMs?: number;
}

const toDevServerError = (cause: unknown): DevServerError =>
  cause instanceof DevServerFailure
    ? new DevServerError({ reason: cause.reason, detail: cause.message })
    : new DevServerError({
        reason: "spawn",
        detail: `Dev server operation failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      });

export const make = (options: DevServerServiceOptions = {}) =>
  Effect.gen(function* () {
    const bus = yield* EventBus.EventBus;
    const runtime = createDevServerRuntime({
      baseEnv: { ...process.env },
      publish: bus.publishSync,
      options: {
        maxServers: options.maxServers ?? 12,
        readyTimeoutMs: options.readyTimeoutMs ?? 60_000,
        stopGraceMs: options.stopGraceMs ?? 3_000,
        startWaitMs: options.startWaitMs ?? 15_000,
      },
    });
    const attempt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: toDevServerError });

    yield* Effect.addFinalizer(() => Effect.promise(runtime.stopAll));

    return DevServerService.of({
      start: Effect.fn("DevServerService.start")((input) => attempt(() => runtime.start(input))),
      list: Effect.fn("DevServerService.list")((filter) =>
        Effect.promise(() => runtime.list(filter)),
      ),
      get: Effect.fn("DevServerService.get")((id) => attempt(() => runtime.get(id))),
      stop: Effect.fn("DevServerService.stop")((id) => attempt(() => runtime.stop(id))),
      restart: Effect.fn("DevServerService.restart")((id) => attempt(() => runtime.restart(id))),
      logs: Effect.fn("DevServerService.logs")((id, tail) => attempt(() => runtime.logs(id, tail))),
    });
  });

export const layer = (options: DevServerServiceOptions = {}) =>
  Layer.effect(DevServerService, make(options));
