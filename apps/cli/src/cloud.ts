import {
  DEFAULT_CLOUD_URL,
  HeartbeatResponse,
  type HeartbeatRequest,
  type MachineInfo,
  PairPollResponse,
  PairStartResponse,
} from "@scuttle/contracts";

import type { Creds } from "./creds.ts";
import type { CliDeps } from "./deps.ts";
import { type ApiResult, callApi, callApiEmpty, normalizeServer } from "./http.ts";

export type PairServer = { kind: "ok"; server: string } | { kind: "invalid"; message: string };

export function pairServer(deps: CliDeps, flag: string | undefined): PairServer {
  const source = flag ? "--server" : "SCUTTLE_CLOUD_URL";
  const chosen = flag || deps.env.SCUTTLE_CLOUD_URL || DEFAULT_CLOUD_URL;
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
  const requested = flag || deps.env.SCUTTLE_CLOUD_URL;

  if (!requested) return null;

  const wanted = normalizeServer(requested);

  if (wanted !== null && wanted === normalizeServer(creds.server)) return null;

  const source = flag ? "--server" : "SCUTTLE_CLOUD_URL";

  return `This machine is paired with ${creds.server}, but ${source} names ${requested}. Its token is only sent to ${creds.server}. Drop ${source}, or run \`scuttle unpair\` and then \`scuttle pair --server ${requested}\`.`;
}

export const pairStart = (deps: CliDeps, server: string, info: MachineInfo) =>
  callApi(deps, server, "/v1/environments/pair/start", PairStartResponse, {
    method: "POST",
    body: info,
  });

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
    return `cloud unreachable at ${server} (${result.message}). Check the network and the URL, then try again.`;
  }

  return `${server} answered ${result.status}: ${result.message}`;
}

export const backoffMs = (baseMs: number, failures: number): number =>
  Math.min(30_000, baseMs * 2 ** Math.max(0, failures - 1));
