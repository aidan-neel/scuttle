import { DEFAULT_LOCAL_URL, REVOKED_MESSAGE } from "./commands/connect.ts";
import {
  DEFAULT_SERVE_HOST,
  DEFAULT_SERVE_PORT,
  describeStartFailure,
  untilAborted,
} from "./commands/serve.ts";
import { type Creds, readCreds, scuttleHome } from "./creds.ts";
import { type CliDeps, type RunningServer, say, warn } from "./deps.ts";
import { runHeartbeats, waitOrWake } from "./heartbeat.ts";

export const CREDS_RECHECK_MS = 30_000;

export const SERVER_RETRY_MS = 30_000;

export const REVOKED_RETRY_MS = 15 * 60_000;

/**
 * The always-on service: serves Scuttle locally and heartbeats to Scuttle Connect until
 * SIGTERM. It never exits on its own, so a supervisor never restarts it in a tight loop.
 */
export async function runDaemon(deps: CliDeps): Promise<number> {
  say(deps, `Scuttle ${deps.version} service starting.`);

  const server = await startLocalServer(deps, true);

  await Promise.all([keepServing(deps, server), superviseHeartbeats(deps)]);
  say(deps, "Scuttle service stopped.");

  return 0;
}

async function startLocalServer(deps: CliDeps, report: boolean): Promise<RunningServer | null> {
  try {
    const server = await deps.startServer({
      host: DEFAULT_SERVE_HOST,
      port: DEFAULT_SERVE_PORT,
      stateDir: scuttleHome(deps),
      seedCwdProject: false,
    });

    say(deps, `Scuttle is running at ${DEFAULT_LOCAL_URL}`);

    return server;
  } catch (error) {
    if (report) {
      const failure = describeStartFailure(error, DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT);

      warn(deps, `${failure} Retrying every ${SERVER_RETRY_MS / 1000} s.`);
    }

    return null;
  }
}

async function keepServing(deps: CliDeps, first: RunningServer | null): Promise<void> {
  let server = first;

  while (server === null && !deps.signal.aborted) {
    await waitOrWake(deps, SERVER_RETRY_MS);

    if (!deps.signal.aborted) server = await startLocalServer(deps, false);
  }

  if (server === null) return;

  await untilAborted(deps.signal);
  await server.stop();
}

async function superviseHeartbeats(deps: CliDeps): Promise<void> {
  let revoked: { token: string; at: number } | null = null;
  let waitingNotice: string | null = null;

  const waitForCreds = async (notice: string) => {
    if (waitingNotice !== notice) warn(deps, notice);

    waitingNotice = notice;
    await waitOrWake(deps, CREDS_RECHECK_MS);
  };

  while (!deps.signal.aborted) {
    const state = readCreds(deps);

    if (state.kind !== "ok") {
      await waitForCreds("Not paired. Waiting for `scuttle pair` to link this machine.");

      continue;
    }

    const { creds } = state;
    const stillRevoked =
      revoked !== null &&
      revoked.token === creds.machineToken &&
      deps.now() - revoked.at < REVOKED_RETRY_MS;

    if (stillRevoked) {
      await waitForCreds(`${REVOKED_MESSAGE} Waiting for new credentials.`);

      continue;
    }

    waitingNotice = null;
    say(deps, `Connecting "${creds.environmentName}" to ${creds.server}.`);

    const end = await runHeartbeats(deps, creds, DEFAULT_LOCAL_URL, () => sameCreds(deps, creds));

    revoked = end.kind === "revoked" ? { token: creds.machineToken, at: deps.now() } : null;
  }
}

function sameCreds(deps: CliDeps, creds: Creds): boolean {
  const state = readCreds(deps);

  return (
    state.kind === "ok" &&
    state.creds.machineToken === creds.machineToken &&
    state.creds.server === creds.server
  );
}
