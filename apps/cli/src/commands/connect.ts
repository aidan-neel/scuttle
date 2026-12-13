import { serverMismatch } from "../cloud.ts";
import { readCreds } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { cliTunnel } from "../tunnel.ts";
import { runHeartbeats } from "../heartbeat.ts";
import { browserUrl, DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT } from "./serve.ts";

export const DEFAULT_LOCAL_URL = browserUrl(DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT);

export const REVOKED_MESSAGE =
  "This machine's token was revoked or removed. Run `scuttle pair --force` again.";

export async function connectCommand(
  deps: CliDeps,
  options: { server?: string | undefined; localUrl?: string | undefined },
): Promise<number> {
  const state = readCreds(deps);

  if (state.kind !== "ok") {
    warn(deps, "Not paired. Run `scuttle pair` first.");

    return 1;
  }

  const { creds } = state;
  const mismatch = serverMismatch(deps, options.server, creds);

  if (mismatch !== null) {
    warn(deps, mismatch);

    return 2;
  }

  say(deps, `Connecting "${creds.environmentName}" to ${creds.server}. Ctrl-C to stop.`);

  const localUrl = options.localUrl || DEFAULT_LOCAL_URL;
  const tunnel = cliTunnel(deps, creds, localUrl);
  const end = await runHeartbeats(deps, creds, localUrl, undefined, tunnel.probe).finally(
    tunnel.close,
  );

  if (end.kind === "revoked") {
    warn(deps, REVOKED_MESSAGE);

    return 1;
  }

  say(deps, "Disconnected.");

  return 0;
}
