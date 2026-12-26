import { HealthStatus, type SshEnvironmentInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { DeviceCommandRunner } from "../../device/DeviceHost.ts";
import { sshForwardArgs } from "../../device/sshCommand.ts";
import { probePort } from "../../devServers/portProbe.ts";
import { reserveLocalPort, type SpawnSsh, terminateSsh } from "../../devServers/tunnelSsh.ts";
import {
  describeRemoteFailure,
  makeRemoteScuttle,
  REMOTE_SCUTTLE_PORT,
  SshEnvironmentError,
} from "./remoteScuttle.ts";
import type { RemoteHostFacts } from "./sshEnvironmentStore.ts";

const FORWARD_TIMEOUT = "20 seconds";
const START_TIMEOUT = "45 seconds";
const HEALTH_TIMEOUT_MS = 10_000;
const HEALTH_INTERVAL = "30 seconds";

export interface SshSession {
  readonly baseUrl: string;
  readonly rttMs: number;
  readonly host: RemoteHostFacts;
  /** Completes once ssh exits or the server behind the tunnel stops answering. */
  readonly closed: Effect.Effect<void>;
  /** Whether a turn runs on the host, or might because the server's answer wasn't readable. */
  readonly busy: Effect.Effect<boolean>;
}

type Health =
  | { readonly kind: "ready"; readonly rttMs: number; readonly version: string }
  | { readonly kind: "foreign" }
  | { readonly kind: "silent" };

const isHealth = Schema.decodeUnknownOption(HealthStatus);

const checkHealth = (baseUrl: string): Effect.Effect<Health> =>
  Effect.promise(async (signal) => {
    const started = Date.now();
    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(HEALTH_TIMEOUT_MS)]),
      });
      const health = isHealth(await response.json().catch(() => null));
      if (health._tag === "None") return { kind: "foreign" };

      return { kind: "ready", rttMs: Date.now() - started, version: health.value.version };
    } catch {
      return { kind: "silent" };
    }
  });

const decodeThreads = Schema.decodeUnknownOption(
  Schema.Struct({
    threads: Schema.Array(Schema.Struct({ status: Schema.Struct({ kind: Schema.String }) })),
  }),
);

const hasRunningTurn = (baseUrl: string): Effect.Effect<boolean> =>
  Effect.promise(async (signal) => {
    try {
      const response = await fetch(`${baseUrl}/api/workspace`, {
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(HEALTH_TIMEOUT_MS)]),
      });
      const workspace = decodeThreads(await response.json());
      if (workspace._tag === "None") return true;

      return workspace.value.threads.some(({ status }) => status.kind === "running");
    } catch {
      return true;
    }
  });

/** Repeats `check` until it returns a value, failing with `error` after `duration`. */
const waitFor = <A, E, E2>(
  check: Effect.Effect<A | null, E>,
  duration: typeof FORWARD_TIMEOUT | typeof START_TIMEOUT,
  onTimeout: Effect.Effect<never, E2>,
) =>
  Effect.gen(function* () {
    while (true) {
      const value = yield* check;
      if (value !== null) return value;
      yield* Effect.sleep("200 millis");
    }
  }).pipe(Effect.timeoutOrElse({ duration, orElse: () => onTimeout }));

const failed = (detail: string) => new SshEnvironmentError({ reason: "failed", detail });

/**
 * Forwards a local port to Scuttle on the host, starting the server there when none answers.
 * Closing the scope ends the tunnel and leaves the remote server running.
 */
export const openSshSession = Effect.fn("SshSession.open")(function* (
  ssh: Omit<SshEnvironmentInput, "label">,
  options: { readonly runner: DeviceCommandRunner; readonly spawnSsh: SpawnSsh },
) {
  const { target } = ssh;
  const remote = makeRemoteScuttle(options.runner, ssh);
  const host = yield* remote.readFacts();

  const localPort = yield* Effect.promise(() => reserveLocalPort());
  if (localPort === null) return yield* failed("No local port is free for the SSH tunnel.");
  const tunnel = yield* Effect.acquireRelease(
    Effect.sync(() =>
      options.spawnSsh(sshForwardArgs(ssh, [{ localPort, remotePort: REMOTE_SCUTTLE_PORT }])),
    ),
    (handle) => Effect.promise(() => terminateSsh(handle)),
  );
  const exited = Effect.promise(() => tunnel.exited);
  const baseUrl = `http://127.0.0.1:${localPort}`;

  const connect = Effect.gen(function* () {
    yield* waitFor(
      Effect.promise(() => probePort(localPort)).pipe(Effect.map((open) => open || null)),
      FORWARD_TIMEOUT,
      Effect.fail(failed(`ssh did not open a tunnel to ${target} in time.`)),
    );

    const running = yield* checkHealth(baseUrl);
    if (running.kind !== "silent") return running;
    yield* remote.start();

    return yield* waitFor(
      checkHealth(baseUrl).pipe(Effect.map((health) => (health.kind === "silent" ? null : health))),
      START_TIMEOUT,
      Effect.gen(function* () {
        const line = yield* remote.lastStartLogLine();

        return yield* new SshEnvironmentError({
          reason: "start_failed",
          detail: `Scuttle did not start on ${target}${line === null ? "" : `: ${line}`}. The log is ~/.scuttle/ssh-serve.log on that host.`,
        });
      }),
    );
  });

  const health = yield* Effect.raceFirst(
    connect,
    exited.pipe(
      Effect.flatMap((code) =>
        Effect.fail(describeRemoteFailure(target, { code, stdout: "", stderr: tunnel.stderr() })),
      ),
    ),
  );
  if (health.kind === "foreign") {
    return yield* new SshEnvironmentError({
      reason: "port_in_use",
      detail: `Another program uses port ${REMOTE_SCUTTLE_PORT} on ${target}. Stop it, then try again.`,
    });
  }

  const stoppedAnswering = Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(HEALTH_INTERVAL);
      const { kind } = yield* checkHealth(baseUrl);
      if (kind !== "ready") return;
    }
  });

  return {
    baseUrl,
    rttMs: health.rttMs,
    host: { ...host, scuttleVersion: health.version },
    closed: Effect.raceFirst(exited.pipe(Effect.asVoid), stoppedAnswering),
    busy: hasRunningTurn(baseUrl),
  } satisfies SshSession;
});
