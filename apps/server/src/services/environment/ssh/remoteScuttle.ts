import type { OsPlatform, SshEnvironmentInput } from "@scuttle/contracts";
import { SshEnvironmentFailureReason } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { parseToken } from "../../../auth/secretToken.ts";
import { SERVER_TOKEN_FILE } from "../../../auth/serverToken.ts";
import type { DeviceCommandResult, DeviceCommandRunner } from "../../device/DeviceHost.ts";
import {
  findConnectFailure,
  outputLines,
  sshCommandArgs,
  sshConnectFailureMessage,
} from "../../device/sshCommand.ts";
import { quoteRemoteArg } from "../../device/sshDeviceScript.ts";
import type { RemoteHostFacts } from "./sshEnvironmentStore.ts";

/** Where `scuttle serve` and the `scuttle pair` service listen unless told otherwise. */
export const REMOTE_SCUTTLE_PORT = 4310;

const COMMAND_TIMEOUT_MS = 30_000;
/** A login can wake an on-demand host, which takes a minute or two. */
const WAKE_TIMEOUT_SECONDS = 150;
const FACTS_MARKER = "scuttle-host-facts";
const TOKEN_MARKER = "scuttle-server-token";
const MISSING_MARKER = "scuttle-not-installed";
const START_LOG = "$HOME/.scuttle/ssh-serve.log";
export const INSTALL_COMMAND = "curl -fsSL https://api.usescuttle.com/install.sh | sh";

export class SshEnvironmentError extends Schema.TaggedError<SshEnvironmentError>()(
  "SshEnvironmentError",
  {
    reason: Schema.Literals([...SshEnvironmentFailureReason.literals, "not_found"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/** Non-interactive SSH shells skip profile files, so add the folders install.sh writes to. */
const remoteShell = (script: string) =>
  `sh -c ${quoteRemoteArg(`export PATH="$HOME/.local/bin:$HOME/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"\n${script}`)}`;

const FACTS_SCRIPT = `command -v scuttle >/dev/null 2>&1 || { echo ${MISSING_MARKER} >&2; exit 3; }
version="$(scuttle --version)" || exit 1
printf '%s\\n' ${FACTS_MARKER} "$(uname -s)" "$(uname -m)" "$(uname -n)" "$version"`;

const START_SCRIPT = `mkdir -p "$HOME/.scuttle" && cd "$HOME" || exit 1
nohup scuttle serve --port ${REMOTE_SCUTTLE_PORT} >"${START_LOG}" 2>&1 </dev/null &`;

/** Covers `scuttle serve`, then the desktop app on macOS and Linux, then the app's WSL server. */
const TOKENS_SCRIPT = `for dir in "\${SCUTTLE_HOME:-$HOME/.scuttle}" \\
  "$HOME/Library/Application Support/dev.scuttle.app" \\
  "\${XDG_DATA_HOME:-$HOME/.local/share}/dev.scuttle.app" \\
  "$HOME/.local/share/scuttle"; do
  [ -r "$dir/${SERVER_TOKEN_FILE}" ] && printf '%s %s\\n' ${TOKEN_MARKER} "$(cat "$dir/${SERVER_TOKEN_FILE}")"
done
true`;

const START_LOG_SCRIPT = `tail -n 5 "${START_LOG}"`;

export const describeRemoteFailure = (
  target: string,
  result: DeviceCommandResult,
): SshEnvironmentError => {
  const connect = findConnectFailure(result);
  if (connect?.reason === "windows_host") {
    return new SshEnvironmentError({
      reason: "windows_host",
      detail: `${target} runs Windows. SSH environments need Linux or macOS. Link a Windows machine through Scuttle Connect instead.`,
    });
  }
  if (connect !== null) {
    return new SshEnvironmentError({
      reason: connect.reason,
      detail: sshConnectFailureMessage(connect.reason, target, connect.detail),
    });
  }
  const lines = outputLines(result.stderr);
  if (lines.includes(MISSING_MARKER)) {
    return new SshEnvironmentError({
      reason: "scuttle_missing",
      detail: `Scuttle is not installed on ${target}. Run \`${INSTALL_COMMAND}\` there, then try again.`,
    });
  }

  return new SshEnvironmentError({
    reason: "failed",
    detail: `SSH to ${target} failed: ${(lines.at(-1) ?? `ssh exited with code ${result.code}`).slice(0, 1_000)}`,
  });
};

const OS_BY_UNAME: Readonly<Record<string, OsPlatform>> = { Darwin: "darwin", Linux: "linux" };
const ARCH_BY_UNAME: Readonly<Record<string, string>> = { x86_64: "x64", aarch64: "arm64" };

/** Reads the lines after the marker, because a login script may print its own output first. */
export const parseHostFacts = (stdout: string): RemoteHostFacts | null => {
  const lines = outputLines(stdout);
  const [system, machine, hostname, scuttleVersion] = lines.slice(lines.indexOf(FACTS_MARKER) + 1);
  if (!lines.includes(FACTS_MARKER) || !system || !machine || !hostname || !scuttleVersion) {
    return null;
  }

  return {
    hostname: hostname.slice(0, 255),
    os: OS_BY_UNAME[system] ?? "other",
    arch: (ARCH_BY_UNAME[machine] ?? machine).slice(0, 32),
    scuttleVersion: scuttleVersion.slice(0, 40),
  };
};

/** Runs our scripts on one host. Each call is its own ssh command and never prompts. */
export const makeRemoteScuttle = (
  runner: DeviceCommandRunner,
  ssh: Omit<SshEnvironmentInput, "label">,
) => {
  const wakes = ssh.connectOnDemand === true;
  /** ssh keeps the first value it gets for an option. */
  const wakeArgs = wakes ? ["-o", `ConnectTimeout=${WAKE_TIMEOUT_SECONDS}`] : [];
  const timeoutMs = wakes ? WAKE_TIMEOUT_SECONDS * 1000 : COMMAND_TIMEOUT_MS;
  const run = (script: string) =>
    runner("ssh", [...wakeArgs, ...sshCommandArgs(ssh, remoteShell(script))], { timeoutMs });

  const runChecked = (script: string) =>
    run(script).pipe(
      Effect.flatMap((result) =>
        result.code === 0
          ? Effect.succeed(result.stdout)
          : Effect.fail(describeRemoteFailure(ssh.target, result)),
      ),
    );

  const readFacts = Effect.fn("RemoteScuttle.readFacts")(function* () {
    const facts = parseHostFacts(yield* runChecked(FACTS_SCRIPT));
    if (facts !== null) return facts;

    return yield* new SshEnvironmentError({
      reason: "failed",
      detail: `${ssh.target} answered, but its output was not readable. Run \`scuttle --version\` there to check the install.`,
    });
  });

  /** Leaves the server running after ssh disconnects, so its agents keep working. */
  const start = Effect.fn("RemoteScuttle.start")(function* () {
    yield* runChecked(START_SCRIPT);
  });

  /** Tokens of Scuttle servers the ssh user has run there. A stopped server may leave its own. */
  const readServerTokens = Effect.fn("RemoteScuttle.readServerTokens")(function* () {
    return outputLines(yield* runChecked(TOKENS_SCRIPT)).flatMap((line) => {
      const [marker, text] = line.split(" ");
      const token = marker === TOKEN_MARKER ? parseToken(text ?? null) : null;
      return token === null ? [] : [token];
    });
  });

  const lastStartLogLine = Effect.fn("RemoteScuttle.lastStartLogLine")(function* () {
    const { stdout } = yield* run(START_LOG_SCRIPT);

    return outputLines(stdout).at(-1) ?? null;
  });

  return { readFacts, readServerTokens, start, lastStartLogLine };
};
