import type {
  DevServerLogs,
  DevServerSnapshot,
  StartDevServerRequest,
  StartDevServerResult,
} from "@scuttle/contracts";
import type { DevServerId, ProjectId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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
    readonly list: (filter?: DevServerListFilter) => Effect.Effect<ReadonlyArray<DevServerSnapshot>>;
    readonly get: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly stop: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly restart: (id: DevServerId) => Effect.Effect<DevServerSnapshot, DevServerError>;
    readonly logs: (id: DevServerId, tail?: number) => Effect.Effect<DevServerLogs, DevServerError>;
  }
>()("scuttle/server/DevServerService") {}
