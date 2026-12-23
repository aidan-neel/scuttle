import * as Schema from "effect/Schema";
import { EnvironmentId, LinkedEnvironment } from "./cloud.ts";
import { RemoteFailureReason } from "./remoteWorker.ts";

export const EnvironmentConnection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("connected"),
    route: Schema.Literals(["direct", "relay", "ssh"]),
    rttMs: Schema.Number,
  }),
  Schema.Struct({ kind: Schema.Literal("idle") }),
  Schema.Struct({ kind: Schema.Literal("connecting") }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: RemoteFailureReason,
    message: Schema.String,
  }),
]);
export type EnvironmentConnection = typeof EnvironmentConnection.Type;

export const FleetEnvironment = Schema.Struct({
  environment: LinkedEnvironment,
  isSelf: Schema.Boolean,
  connection: EnvironmentConnection,
});
export type FleetEnvironment = typeof FleetEnvironment.Type;

export const FleetEnvironmentList = Schema.Struct({
  selfEnvironmentId: Schema.NullOr(EnvironmentId),
  environments: Schema.Array(FleetEnvironment),
});
export type FleetEnvironmentList = typeof FleetEnvironmentList.Type;
