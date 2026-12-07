import { DEFAULT_LOCAL_URL, REVOKED_MESSAGE } from "./commands/connect.ts";
import {
  browserUrl,
  DEFAULT_SERVE_HOST,
  DEFAULT_SERVE_PORT,
  describeStartFailure,
} from "./commands/serve.ts";
import { readCreds, scuttleHome } from "./creds.ts";
import { type CliDeps, say, warn } from "./deps.ts";
import { runHeartbeats, waitOrWake } from "./heartbeat.ts";

export const CREDS_RECHECK_MS = 30_000;

interface LocalServer {
  url: string;
  stop: () => Promise<void>;
}

/**
 * The always-on service: serves Scuttle locally and heartbeats to Scuttle Connect until
 * SIGTERM. It never exits on its own, so a supervisor never restarts it in a tight loop.
 */
export async function runDaemon(deps: CliDeps): Promise<number> {
  say(deps, `Scuttle ${deps.version} service starting.`);

  const local = await startLocalServer(deps);

  try {
    await superviseHeartbeats(deps, local.url);
  } finally {
    await local.stop();
  }

  say(deps, "Scuttle service stopped.");

  return 0;
}

async function startLocalServer(deps: CliDeps): Promise<LocalServer> {
  try {
    const server = await deps.startServer({
      host: DEFAULT_SERVE_HOST,
      port: DEFAULT_SERVE_PORT,
      stateDir: scuttleHome(deps),
      seedCwdProject: false,
    });
    const url = browserUrl(DEFAULT_SERVE_HOST, server.port);

    say(deps, `Scuttle is running at ${url}`);

    return { url, stop: server.stop };
  } catch (error) {
    warn(
      deps,
      `${describeStartFailure(error, DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT)} Heartbeats report whichever server answers at ${DEFAULT_LOCAL_URL}.`,
    );

    return { url: DEFAULT_LOCAL_URL, stop: async () => {} };
  }
}

async function superviseHeartbeats(deps: CliDeps, localUrl: string): Promise<void> {
  let revokedToken: string | null = null;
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

    if (creds.machineToken === revokedToken) {
      await waitForCreds(`${REVOKED_MESSAGE} Waiting for new credentials.`);

      continue;
    }

    waitingNotice = null;
    say(deps, `Connecting "${creds.environmentName}" to ${creds.server}.`);

    const end = await runHeartbeats(deps, creds, localUrl);

    if (end.kind === "revoked") revokedToken = creds.machineToken;
  }
}
