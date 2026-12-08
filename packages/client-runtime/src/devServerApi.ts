import {
  DevServerLogs,
  DevServerSnapshot,
  OpenTunnelResult,
  type OpenTunnelRequest,
  StartDevServerResult,
  type StartDevServerRequest,
  TunnelSnapshot,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, postJson, requestJsonSync, requestVoid } from "./httpHelpers.ts";

const decodeServers = lazyDecode(Schema.Array(DevServerSnapshot));
const decodeServer = lazyDecode(DevServerSnapshot);
const decodeStartResult = lazyDecode(StartDevServerResult);
const decodeLogs = lazyDecode(DevServerLogs);
const decodeTunnels = lazyDecode(Schema.Array(TunnelSnapshot));
const decodeOpenResult = lazyDecode(OpenTunnelResult);

export interface ScuttleDevServerApi {
  readonly listDevServers: (options?: {
    readonly projectId?: string;
  }) => Promise<ReadonlyArray<DevServerSnapshot>>;
  readonly startDevServer: (input: StartDevServerRequest) => Promise<StartDevServerResult>;
  readonly stopDevServer: (serverId: string) => Promise<DevServerSnapshot>;
  readonly restartDevServer: (serverId: string) => Promise<DevServerSnapshot>;
  readonly getDevServerLogs: (
    serverId: string,
    options?: { readonly tail?: number },
  ) => Promise<DevServerLogs>;
  readonly listTunnels: () => Promise<ReadonlyArray<TunnelSnapshot>>;
  readonly openTunnel: (input: OpenTunnelRequest) => Promise<OpenTunnelResult>;
  readonly closeTunnel: (tunnelId: string) => Promise<void>;
}

export const createScuttleDevServerApi = (baseUrl?: string): ScuttleDevServerApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  const serverPath = (serverId: string, action: string) =>
    `/api/dev-servers/${encodeURIComponent(serverId)}/${action}`;

  const query = (entries: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(entries)) {
      if (value !== undefined) qs.set(key, String(value));
    }
    return qs.size > 0 ? `?${qs.toString()}` : "";
  };

  return {
    listDevServers: (options) =>
      json(`/api/dev-servers${query({ projectId: options?.projectId })}`, undefined, decodeServers),
    startDevServer: (input) => json("/api/dev-servers/start", postJson(input), decodeStartResult),
    stopDevServer: (serverId) => json(serverPath(serverId, "stop"), postJson(), decodeServer),
    restartDevServer: (serverId) => json(serverPath(serverId, "restart"), postJson(), decodeServer),
    getDevServerLogs: (serverId, options) =>
      json(
        `${serverPath(serverId, "logs")}${query({ tail: options?.tail })}`,
        undefined,
        decodeLogs,
      ),
    listTunnels: () => json("/api/tunnels", undefined, decodeTunnels),
    openTunnel: (input) => json("/api/tunnels/open", postJson(input), decodeOpenResult),
    closeTunnel: (tunnelId) =>
      Effect.runPromise(
        requestVoid(baseUrl, `/api/tunnels/${encodeURIComponent(tunnelId)}/close`, postJson()),
      ),
  };
};
