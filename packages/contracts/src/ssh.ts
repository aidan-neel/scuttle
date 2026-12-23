import * as Schema from "effect/Schema";

const Bounded = (max: number) => Schema.String.check(Schema.isBetweenLength(1, max));

/** `user@host`, a host name, or an alias from ~/.ssh/config. Never starts with a dash. */
export const SshTarget = Bounded(255).check(
  Schema.isPattern(/^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._:-]*$/),
);

export const SshIdentityFile = Bounded(1024).check(Schema.isPattern(/^[^-\s][^\r\n\0]*$/));

export const SshPort = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(65535),
);

export const SshHostInput = Schema.Struct({
  label: Bounded(80),
  target: SshTarget,
  port: Schema.optionalKey(SshPort),
  identityFile: Schema.optionalKey(SshIdentityFile),
});
export type SshHostInput = typeof SshHostInput.Type;

/** What ssh needs to reach a host, without the name people see. */
export type SshConnection = Omit<SshHostInput, "label">;

/** Failures ssh reports before anything of ours runs on the host. */
export const SshConnectFailureReason = Schema.Literals([
  "host_key_unknown",
  "host_key_changed",
  "auth",
  "resolve",
  "connect",
  "windows_host",
]);
export type SshConnectFailureReason = typeof SshConnectFailureReason.Type;
