import * as Schema from "effect/Schema";
import { LinkedEnvironment } from "./cloud.ts";
import { SshConnectFailureReason, SshHostInput, SshTarget } from "./ssh.ts";

export const SSH_ENVIRONMENT_ID_PREFIX = "ssh_";

/** SSH environments belong to one Scuttle server. Scuttle Connect never issues or sees their ids. */
export const isSshEnvironmentId = (id: string | null | undefined): boolean =>
  id?.startsWith(SSH_ENVIRONMENT_ID_PREFIX) === true;

export const SshEnvironmentInput = Schema.Struct({
  ...SshHostInput.fields,
  /** Connects when the host is used and disconnects after, so a machine that sleeps when idle can. */
  connectOnDemand: Schema.optionalKey(Schema.Boolean),
});
export type SshEnvironmentInput = typeof SshEnvironmentInput.Type;

export const SshEnvironmentFailureReason = Schema.Literals([
  ...SshConnectFailureReason.literals,
  "scuttle_missing",
  "port_in_use",
  "start_failed",
  "failed",
]);
export type SshEnvironmentFailureReason = typeof SshEnvironmentFailureReason.Type;

export const SshEnvironmentState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("idle") }),
  Schema.Struct({ kind: Schema.Literal("connecting") }),
  Schema.Struct({ kind: Schema.Literal("connected"), rttMs: Schema.Number }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    reason: SshEnvironmentFailureReason,
    message: Schema.String,
  }),
]);
export type SshEnvironmentState = typeof SshEnvironmentState.Type;

/** A host reached over SSH, shaped like a linked machine so both share one environment list. */
export const SshEnvironment = Schema.Struct({
  environment: LinkedEnvironment,
  ssh: SshEnvironmentInput,
  state: SshEnvironmentState,
});
export type SshEnvironment = typeof SshEnvironment.Type;

export const SshEnvironmentList = Schema.Struct({ environments: Schema.Array(SshEnvironment) });
export type SshEnvironmentList = typeof SshEnvironmentList.Type;

/** A host named in the ssh config of the machine that runs Scuttle. */
export const SshConfigHost = Schema.Struct({
  alias: SshTarget,
  /** `user@host` as far as the entry says, so people can tell aliases apart. */
  address: Schema.String,
});
export type SshConfigHost = typeof SshConfigHost.Type;

export const SshConfigHostList = Schema.Struct({ hosts: Schema.Array(SshConfigHost) });
export type SshConfigHostList = typeof SshConfigHostList.Type;
