import { reachability } from "../../server/src/cloud/reachability.ts";
import type { LocalServerState } from "@scuttle/contracts";

import { describeFailure, heartbeat, retryDelayMs } from "./cloud.ts";
import type { Creds } from "./creds.ts";
import { type CliDeps, say, warn } from "./deps.ts";
import { authHeaders } from "./localServer.ts";

export const WAKE_CHECK_MS = 5000;

const RETRY_BASE_MS = 5000;

export type HeartbeatEnd = { kind: "stopped" } | { kind: "revoked" } | { kind: "changed" };

export type WaitEnd = "elapsed" | "woke" | "aborted";

export async function runHeartbeats(
  deps: CliDeps,
  creds: Creds,
  localUrl: string,
  isCurrent: () => boolean = () => true,
  onProbe?: (body: string) => void,
): Promise<HeartbeatEnd> {
  const override = deps.env.SCUTTLE_REACHABILITY_URL;
  let failures = 0;
  let lastLocal: LocalServerState | null = null;
  let lastUpdateRequestId: string | null = null;

  while (!deps.signal.aborted) {
    if (!isCurrent()) return { kind: "changed" };

    const localServer = await probeLocal(deps, localUrl, onProbe);
    const direct = reachability(localUrl, override);
    const beat = await heartbeat(deps, creds, {
      scuttleVersion: deps.version,
      localServer,
      ...(direct ? { reachability: direct } : {}),
    });

    if (beat.kind === "status" && (beat.status === 401 || beat.status === 404)) {
      return { kind: "revoked" };
    }

    let waitMs: number;

    if (beat.kind === "ok") {
      if (failures > 0) say(deps, "Reconnected to Scuttle Connect.");

      if (failures > 0 || lastLocal !== localServer) {
        say(deps, `Online. Local Scuttle server ${localServer} at ${localUrl}.`);
      }

      failures = 0;
      lastLocal = localServer;
      const updateRequest = beat.value.updateRequest;
      if (
        localServer === "up" &&
        updateRequest !== undefined &&
        updateRequest.id !== lastUpdateRequestId
      ) {
        if (await forwardUpdateRequest(deps, localUrl, updateRequest.id)) {
          lastUpdateRequestId = updateRequest.id;
        }
      }
      waitMs = Math.min(300, Math.max(5, beat.value.nextHeartbeatSeconds)) * 1000;
    } else {
      failures += 1;
      waitMs = retryDelayMs(RETRY_BASE_MS, failures, deps.random);

      if (failures === 1) {
        warn(deps, `Heartbeat failed, retrying: ${describeFailure(creds.server, beat)}`);
      }
    }

    if ((await waitOrWake(deps, waitMs)) === "woke") {
      say(deps, "Woke from sleep. Sending a heartbeat now.");
    }
  }

  return { kind: "stopped" };
}

/**
 * Sleeps in short steps and returns early when the wall clock jumps ahead, since timers
 * do not count time the machine spent suspended.
 */
export async function waitOrWake(deps: CliDeps, totalMs: number): Promise<WaitEnd> {
  let remaining = totalMs;

  while (remaining > 0) {
    if (deps.signal.aborted) return "aborted";

    const step = Math.min(WAKE_CHECK_MS, remaining);
    const before = deps.now();

    await deps.sleep(step, deps.signal);

    if (deps.signal.aborted) return "aborted";

    if (isClockJump(step, deps.now() - before)) return "woke";

    remaining -= step;
  }

  return "elapsed";
}

export const isClockJump = (plannedMs: number, observedMs: number): boolean =>
  observedMs > Math.max(plannedMs, WAKE_CHECK_MS) * 2;

async function probeLocal(
  deps: CliDeps,
  localUrl: string,
  onProbe?: (body: string) => void,
): Promise<LocalServerState> {
  try {
    const response = await deps.fetch(`${localUrl.replace(/\/+$/, "")}/api/health`, {
      headers: authHeaders(deps, localUrl),
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(2000)]),
    });

    onProbe?.(response.ok ? await response.text() : "");
    return response.ok || response.status === 401 ? "up" : "down";
  } catch {
    onProbe?.("");
    return "down";
  }
}

async function forwardUpdateRequest(
  deps: CliDeps,
  localUrl: string,
  requestId: string,
): Promise<boolean> {
  try {
    const response = await deps.fetch(`${localUrl.replace(/\/+$/, "")}/api/updates/local-apply`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(deps, localUrl) },
      body: JSON.stringify({ requestId }),
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(5000)]),
    });

    return response.ok;
  } catch {
    return false;
  }
}
