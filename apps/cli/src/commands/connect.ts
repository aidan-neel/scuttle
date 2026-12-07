import type { LocalServerState } from "@scuttle/contracts";

import { backoffMs, describeFailure, heartbeat, serverMismatch } from "../cloud.ts";
import { readCreds } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { browserUrl, DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT } from "./serve.ts";

export const DEFAULT_LOCAL_URL = browserUrl(DEFAULT_SERVE_HOST, DEFAULT_SERVE_PORT);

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

  const { server } = creds;
  const localUrl = options.localUrl || DEFAULT_LOCAL_URL;
  let failures = 0;
  let lastLocal: LocalServerState | null = null;

  say(deps, `Connecting "${creds.environmentName}" to ${server}. Ctrl-C to stop.`);

  while (!deps.signal.aborted) {
    const localServer = await probeLocal(deps, localUrl);
    const beat = await heartbeat(deps, creds, { scuttleVersion: deps.version, localServer });
    let waitMs: number;

    if (beat.kind === "ok") {
      if (failures > 0) say(deps, "Reconnected to Scuttle Connect.");

      if (failures > 0 || lastLocal === null || lastLocal !== localServer) {
        say(deps, `Online. Local Scuttle server ${localServer} at ${localUrl}.`);
      }

      failures = 0;
      lastLocal = localServer;
      waitMs = Math.min(300, Math.max(5, beat.value.nextHeartbeatSeconds)) * 1000;
    } else if (beat.kind === "status" && (beat.status === 401 || beat.status === 404)) {
      warn(deps, "This machine's token was revoked or removed. Run `scuttle pair --force` again.");

      return 1;
    } else {
      failures += 1;
      waitMs = backoffMs(5000, failures);

      if (failures === 1)
        warn(deps, `Heartbeat failed, retrying: ${describeFailure(server, beat)}`);
    }

    await deps.sleep(waitMs, deps.signal);
  }

  say(deps, "Disconnected.");

  return 0;
}

async function probeLocal(deps: CliDeps, localUrl: string): Promise<LocalServerState> {
  try {
    const response = await deps.fetch(`${localUrl.replace(/\/+$/, "")}/api/health`, {
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(2000)]),
    });

    return response.ok ? "up" : "down";
  } catch {
    return "down";
  }
}
