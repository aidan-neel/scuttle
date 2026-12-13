import {
  DEFAULT_CLOUD_URL,
  HeartbeatResponse,
  type HeartbeatRequest,
  type MachineInfo,
  PairPollResponse,
  PairStartResponse,
} from "@scuttle/contracts";

import { reachability } from "../../server/src/cloud/reachability.ts";
import type { Creds } from "./creds.ts";
import type { CliDeps } from "./deps.ts";
import { type ApiResult, callApi, callApiEmpty, normalizeServer } from "./http.ts";

export type PairServer = { kind: "ok"; server: string } | { kind: "invalid"; message: string };

const envServer = (deps: CliDeps) => {
  const connect = deps.env.SCUTTLE_CONNECT_URL?.trim();
  if (connect) return { source: "SCUTTLE_CONNECT_URL", value: connect };

  const cloud = deps.env.SCUTTLE_CLOUD_URL?.trim();
  if (cloud) return { source: "SCUTTLE_CLOUD_URL", value: cloud };

  return null;
};

export function pairServer(deps: CliDeps, flag: string | undefined): PairServer {
  const fromEnv = envServer(deps);
  const source = flag ? "--server" : (fromEnv?.source ?? "SCUTTLE_CONNECT_URL");
  const chosen = flag || fromEnv?.value || DEFAULT_CLOUD_URL;
  const server = normalizeServer(chosen);

  if (server !== null) return { kind: "ok", server };

  return {
    kind: "invalid",
    message: `${source} must be a full https URL, like ${DEFAULT_CLOUD_URL}. Plain http is allowed only for localhost.`,
  };
}

/** The machine token only ever goes to the server that issued it, so a different one is refused. */
export function serverMismatch(
  deps: CliDeps,
  flag: string | undefined,
  creds: Creds,
): string | null {
  const fromEnv = envServer(deps);
  const requested = flag || fromEnv?.value;

  if (!requested) return null;

  const wanted = normalizeServer(requested);

  if (wanted !== null && wanted === normalizeServer(creds.server)) return null;

  const source = flag ? "--server" : (fromEnv?.source ?? "SCUTTLE_CONNECT_URL");

  return `This machine is paired with ${creds.server}, but ${source} names ${requested}. Its token is only sent to ${creds.server}. Drop ${source}, or run \`scuttle unpair\` and then \`scuttle pair --server ${requested}\`.`;
}

export const pairStart = (deps: CliDeps, server: string, info: MachineInfo) => {
  const direct = reachability("", deps.env.SCUTTLE_REACHABILITY_URL);

  return callApi(deps, server, "/v1/environments/pair/start", PairStartResponse, {
    method: "POST",
    body: direct ? { ...info, reachability: direct } : info,
  });
};

export const pairPoll = (deps: CliDeps, server: string, pollSecret: string) =>
  callApi(deps, server, "/v1/environments/pair/poll", PairPollResponse, {
    method: "POST",
    body: { pollSecret },
  });

export const heartbeat = (deps: CliDeps, creds: Creds, body: HeartbeatRequest) =>
  callApi(
    deps,
    creds.server,
    `/v1/environments/${encodeURIComponent(creds.environmentId)}/heartbeat`,
    HeartbeatResponse,
    { method: "POST", body, token: creds.machineToken },
  );

export const deleteEnvironment = (deps: CliDeps, creds: Creds) =>
  callApiEmpty(deps, creds.server, `/v1/environments/${encodeURIComponent(creds.environmentId)}`, {
    method: "DELETE",
    token: creds.machineToken,
  });

export function describeFailure(
  server: string,
  result: Exclude<ApiResult<unknown>, { kind: "ok" }>,
): string {
  if (result.kind === "network") {
    return `Scuttle Connect is unreachable at ${server} (${result.message}). Check the network and the URL, then try again.`;
  }

  return `${server} answered ${result.status}: ${result.message}`;
}

const MAX_BACKOFF_MS = 30_000;

export const backoffMs = (baseMs: number, failures: number): number =>
  Math.min(MAX_BACKOFF_MS, baseMs * 2 ** Math.max(0, failures - 1));

/** Backoff spread by ±20% so machines that lost the network together do not retry in lockstep. */
export const retryDelayMs = (baseMs: number, failures: number, random: () => number): number =>
  Math.min(MAX_BACKOFF_MS, Math.round(backoffMs(baseMs, failures) * (0.8 + 0.4 * random())));
