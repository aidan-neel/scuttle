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
import { type ApiResult, callApi, callApiEmpty, trimServer } from "./http.ts";

export function resolveServer(
  deps: CliDeps,
  flag: string | undefined,
  saved: Creds | null,
): string {
  const chosen = flag || deps.env.SCUTTLE_CLOUD_URL || saved?.server || DEFAULT_CLOUD_URL;

  return trimServer(chosen);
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
