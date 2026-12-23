import type { SshConnectFailureReason, SshConnection, SshFailureReason } from "@scuttle/contracts";
import type { DeviceCommandResult } from "./DeviceHost.ts";
import {
  NODE_MISSING_MESSAGE,
  quoteRemoteArg,
  remoteDeviceEnvironment,
} from "./sshDeviceScript.ts";

export interface SshFailure {
  readonly reason: SshFailureReason;
  readonly message: string;
}

export const sshOptionArgs = (config: Omit<SshConnection, "target">) => [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=15",
  ...(config.port === undefined ? [] : ["-p", String(config.port)]),
  ...(config.identityFile === undefined
    ? []
    : ["-i", config.identityFile, "-o", "IdentitiesOnly=yes"]),
];

export const sshCommandArgs = (config: SshConnection, remoteCommand: string) => [
  ...sshOptionArgs(config),
  "-T",
  "--",
  config.target,
  remoteCommand,
];

export const sshForwardArgs = (
  config: SshConnection,
  forwards: ReadonlyArray<{ readonly localPort: number; readonly remotePort: number }>,
) => [
  ...sshOptionArgs(config),
  "-o",
  "ExitOnForwardFailure=yes",
  "-o",
  "ServerAliveInterval=10",
  "-o",
  "ServerAliveCountMax=3",
  "-o",
  "ControlMaster=no",
  "-o",
  "ControlPath=none",
  "-N",
  ...forwards.flatMap((forward) => [
    "-L",
    `127.0.0.1:${forward.localPort}:127.0.0.1:${forward.remotePort}`,
  ]),
  "--",
  config.target,
];

export const remoteShell = (script: string) =>
  `sh -c ${quoteRemoteArg(remoteDeviceEnvironment + script)}`;

export const remoteExec = (owner: string, command: string, args: ReadonlyArray<string>) =>
  remoteShell(
    `mkdir -p "$HOME/.scuttle/device/hosts/${owner}" && cd "$HOME/.scuttle/device/hosts/${owner}" && exec ${[command, ...args].map(quoteRemoteArg).join(" ")}`,
  );

const CONNECT_FAILURES: ReadonlyArray<readonly [SshConnectFailureReason, RegExp]> = [
  ["host_key_changed", /REMOTE HOST IDENTIFICATION HAS CHANGED/],
  ["host_key_unknown", /^Host key verification failed\.?$/],
  ["host_key_unknown", /^No (?:ED25519|RSA|ECDSA)? ?host key is known for /],
  [
    "auth",
    /^\S+: Permission denied \(|^Permission denied \(|No supported authentication methods|Too many authentication failures/,
  ],
  ["resolve", /^ssh: Could not resolve hostname /],
  ["connect", /^ssh: connect to host |^Connection (?:refused|timed out|closed by)/],
];

const WINDOWS_SIGNS = [
  /is not recognized as an internal or external command/,
  /The term '.+' is not recognized as/,
  /'sh' is not recognized/,
];

const here = "the machine running this Scuttle server";

export const sshConnectFailureMessage = (
  reason: Exclude<SshConnectFailureReason, "windows_host">,
  target: string,
  detail: string,
) => {
  const trimmed = detail.replace(/\.$/, "");
  switch (reason) {
    case "host_key_unknown":
      return `SSH does not trust the host key of ${target} yet. From ${here}, run \`ssh ${target}\` once, verify the fingerprint, and accept it. Then try again.`;
    case "host_key_changed":
      return `The host key of ${target} changed. If that is expected, run \`ssh-keygen -R ${target}\` on ${here}, connect once with ssh to verify and accept the new key, then try again.`;
    case "auth":
      return `SSH login to ${target} failed: ${trimmed}. The machine running this Scuttle server must log in without a password prompt; add its public key to the host's authorized_keys or set an identity file.`;
    case "resolve":
      return `Could not resolve the host name in ${target}: ${trimmed}. Check the spelling, or use its IP address or Tailscale name.`;
    case "connect":
      return `Could not reach ${target}: ${trimmed}. Check that the host is on, its SSH server is running, and the port is right.`;
  }
};

export const sshFailureMessage = (reason: SshFailureReason, target: string, detail: string) => {
  const trimmed = detail.replace(/\.$/, "");
  switch (reason) {
    case "windows_host":
      return `${target} runs Windows. SSH device hosts need macOS (for iOS Simulators) or Linux (for Android emulators). Run Scuttle on that machine instead.`;
    case "node_missing":
      return `Node.js is not on the non-interactive SSH PATH of ${target}. Install Node.js 22.12 or newer there (for example with Homebrew), or link it into ~/.local/bin, then test again.`;
    case "unsupported_host":
      return `${target} has no usable device platform: ${trimmed}`;
    case "failed":
      return `The device host ${target} failed: ${trimmed}`;
    default:
      return sshConnectFailureMessage(reason, target, detail);
  }
};

export const outputLines = (output: string): ReadonlyArray<string> =>
  output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

/** Finds a failure that happened before our command ran; ssh exits 255 for its own failures. */
export const findConnectFailure = (
  result: DeviceCommandResult,
): { readonly reason: SshConnectFailureReason; readonly detail: string } | null => {
  const lines = outputLines(result.stderr);

  if (result.code === 255) {
    for (const [reason, pattern] of CONNECT_FAILURES) {
      const detail = lines.find((line) => pattern.test(line));
      if (detail !== undefined) return { reason, detail };
    }
  }
  if (result.code === 9009 || lines.some((line) => WINDOWS_SIGNS.some((sign) => sign.test(line)))) {
    return { reason: "windows_host", detail: "" };
  }

  return null;
};

/** Explains why an ssh call to a device host failed. */
export const classifySshFailure = (target: string, result: DeviceCommandResult): SshFailure => {
  const lines = outputLines(result.stderr);
  const failure = (reason: SshFailureReason, detail: string): SshFailure => ({
    reason,
    message: sshFailureMessage(reason, target, detail),
  });

  const connect = findConnectFailure(result);
  if (connect !== null) return failure(connect.reason, connect.detail);
  if (lines.some((line) => line.includes(NODE_MISSING_MESSAGE))) return failure("node_missing", "");
  const last = lines.at(-1) ?? `ssh exited with code ${result.code}`;
  if (last.startsWith("No device platform is available")) return failure("unsupported_host", last);

  return failure("failed", last.slice(0, 1_000));
};
