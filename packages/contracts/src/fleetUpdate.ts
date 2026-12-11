import * as Schema from "effect/Schema";
import { EnvironmentUpdateReport, LinkedEnvironment } from "./cloud.ts";

/** The other machines on the Scuttle Connect account, or why they can't be listed. */
export const FleetRemoteUpdates = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("signed-out") }),
  Schema.Struct({ kind: Schema.Literal("ready"), environments: Schema.Array(LinkedEnvironment) }),
  Schema.Struct({ kind: Schema.Literal("unavailable"), message: Schema.String }),
]);
export type FleetRemoteUpdates = typeof FleetRemoteUpdates.Type;

/**
 * Pending updates on this machine and on every linked machine. `installApp` is true while an
 * update run waits for this machine's desktop app to install its own update.
 */
export const FleetUpdateOverview = Schema.Struct({
  local: EnvironmentUpdateReport,
  installApp: Schema.Boolean,
  remote: FleetRemoteUpdates,
});
export type FleetUpdateOverview = typeof FleetUpdateOverview.Type;
