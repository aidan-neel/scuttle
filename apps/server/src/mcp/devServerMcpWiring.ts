import type { Database } from "bun:sqlite";
import {
  type DevServerSnapshot,
  OpenTunnelRequest,
  StartDevServerRequest,
  type TunnelSnapshot,
} from "@scuttle/contracts";
import { DevServerId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DevServerService } from "../services/devServers/DevServerService.ts";
import { TunnelService } from "../services/devServers/TunnelService.ts";
import { readThreadById } from "../services/threadStore.ts";
import {
  DEV_SERVER_MCP_TOOL_NAMES,
  type DevServerMcpDeps,
  type DevServerRow,
  dispatchDevServerMcpTool,
  type TunnelRow,
} from "./devServerMcpTools.ts";
import type { McpExtension } from "./mcpExtensions.ts";

const decodeStart = Schema.decodeUnknownSync(StartDevServerRequest);
const decodeTunnel = Schema.decodeUnknownSync(OpenTunnelRequest);

const run = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(effect.pipe(Effect.mapError((error) => new Error(error.message))));

const serverRow = (server: DevServerSnapshot): DevServerRow => ({
  id: server.id,
  name: server.name,
  status: server.status,
  cwd: server.cwd,
  url: server.status === "running" ? server.url : null,
  port: server.status === "running" || server.status === "starting" ? server.port : null,
  ...(server.notice === undefined ? {} : { notice: server.notice }),
  ...(server.status === "crashed" ? { error: server.error } : {}),
});

const tunnelRow = (tunnel: TunnelSnapshot): TunnelRow => ({
  id: tunnel.id,
  label: tunnel.label,
  status: tunnel.status,
  localUrl: tunnel.localUrl,
  ...(tunnel.status === "error" ? { error: tunnel.error } : {}),
});

export const buildDevServerMcpExtension = (db: Database) =>
  Effect.gen(function* () {
    const devServers = yield* DevServerService;
    const tunnels = yield* TunnelService;

    const deps: DevServerMcpDeps = {
      startDevServer: async (input) => {
        const result = await run(devServers.start(decodeStart(input)));
        return { ...serverRow(result.server), reused: result.reused };
      },
      listDevServers: async () => (await run(devServers.list())).map(serverRow),
      listTunnels: async () => (await run(tunnels.list())).map(tunnelRow),
      devServerLogs: (id, tail) => run(devServers.logs(DevServerId.make(id), tail)),
      stopDevServer: async (id) => {
        const server = await run(devServers.stop(DevServerId.make(id)));
        return { id: server.id, status: server.status };
      },
      openTunnel: async ({ port, ...rest }) => {
        const request = decodeTunnel({
          ...rest,
          ...(port === undefined ? {} : { remotePort: port }),
        });
        const result = await run(tunnels.open(request));
        return { ...tunnelRow(result.tunnel), reused: result.reused };
      },
      threadContext: (threadId) => {
        const thread = readThreadById(db, threadId);
        return thread ? { projectId: thread.projectId, cwd: thread.cwd } : null;
      },
    };

    const extension: McpExtension = [
      DEV_SERVER_MCP_TOOL_NAMES,
      (name, args, session) => dispatchDevServerMcpTool(name, args, session, deps),
    ];

    return extension;
  });
