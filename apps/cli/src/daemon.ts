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

export const RESTART_GRACE_MS = 3_000;

export const RESTART_IDLE_POLL_MS = 2_000;

/**
 * The always-on service: serves Scuttle locally and heartbeats to Scuttle Connect until
 * SIGTERM (or until a binary self-update finishes and the server is idle, so the supervisor
 * immediately relaunches the new version).
 */
export async function runDaemon(deps: CliDeps): Promise<number> {
  say(deps, `Scuttle ${deps.version} service starting.`);

  const stopController = new AbortController();
  const forwardAbort = () => stopController.abort();

  if (deps.signal.aborted) stopController.abort();
  else deps.signal.addEventListener("abort", forwardAbort, { once: true });

  const daemonDeps: CliDeps = { ...deps, signal: stopController.signal };
  const state: { server: RunningServer | null; restarting: boolean } = {
    server: null,
    restarting: false,
  };

  const scheduleRestart = (version: string) => {
    if (state.restarting || daemonDeps.signal.aborted) return;
    state.restarting = true;

    void waitForIdleAndRestart(daemonDeps, state, version, () => stopController.abort());
  };

  try {
    state.server = await startLocalServer(daemonDeps, true, scheduleRestart);

    await Promise.all([
      keepServing(daemonDeps, state, scheduleRestart),
      superviseHeartbeats(daemonDeps, () => state.server?.handlesHeartbeats === true),
    ]);
    say(deps, "Scuttle service stopped.");

    return 0;
  } finally {
    deps.signal.removeEventListener("abort", forwardAbort);
  }
}

async function waitForIdleAndRestart(
  deps: CliDeps,
  state: { readonly server: RunningServer | null },
  version: string,
  triggerStop: () => void,
): Promise<void> {
  await deps.sleep(RESTART_GRACE_MS, deps.signal);

  let announcedWait = false;
  while (!deps.signal.aborted && state.server?.isBusy !== undefined) {
    let busy = false;
    try {
      busy = await state.server.isBusy();
    } catch {
      busy = false;
    }

    if (!busy) break;

    if (!announcedWait) {
      announcedWait = true;
      say(
        deps,
        `Updated Scuttle to v${version}. Waiting for active turns to finish before restarting...`,
      );
    }

    await deps.sleep(RESTART_IDLE_POLL_MS, deps.signal);
  }

  if (deps.signal.aborted) return;

  say(deps, `Updated Scuttle to v${version}. Restarting service...`);
  triggerStop();
}

async function startLocalServer(
  deps: CliDeps,
  report: boolean,
  onBinaryUpdated: (version: string) => void,
): Promise<RunningServer | null> {
  try {
    const server = await deps.startServer(
      {
        host: DEFAULT_SERVE_HOST,
        port: DEFAULT_SERVE_PORT,
        stateDir: scuttleHome(deps),
        seedCwdProject: false,
      },
      { onBinaryUpdated },
    );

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

async function keepServing(
  deps: CliDeps,
  state: { server: RunningServer | null },
  onBinaryUpdated: (version: string) => void,
): Promise<void> {
  while (state.server === null && !deps.signal.aborted) {
    await waitOrWake(deps, SERVER_RETRY_MS);

    if (!deps.signal.aborted) {
      state.server = await startLocalServer(deps, false, onBinaryUpdated);
    }
  }

  if (state.server === null) return;

  await untilAborted(deps.signal);
  await state.server.stop();
}

async function superviseHeartbeats(
  deps: CliDeps,
  serverHandlesHeartbeats: () => boolean,
): Promise<void> {
  let revoked: { token: string; at: number } | null = null;
  let waitingNotice: string | null = null;

  const waitForCreds = async (notice: string) => {
    if (waitingNotice !== notice) warn(deps, notice);

    waitingNotice = notice;
    await waitOrWake(deps, CREDS_RECHECK_MS);
  };

  while (!deps.signal.aborted) {
    if (serverHandlesHeartbeats()) {
      await untilAborted(deps.signal);

      return;
    }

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

    const end = await runHeartbeats(
      deps,
      creds,
      DEFAULT_LOCAL_URL,
      () => sameCreds(deps, creds) && !serverHandlesHeartbeats(),
    );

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
