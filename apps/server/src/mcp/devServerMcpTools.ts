import { NetworkPort } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const StartArgs = Schema.Struct({
  command: NonEmpty,
  cwd: Schema.optionalKey(NonEmpty),
  name: Schema.optionalKey(NonEmpty),
  port: Schema.optionalKey(NetworkPort),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  reuseExisting: Schema.optionalKey(Schema.Boolean),
});

const LogsArgs = Schema.Struct({
  id: NonEmpty,
  tail: Schema.optionalKey(
    Schema.Number.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(500),
    ),
  ),
});

const IdArgs = Schema.Struct({ id: NonEmpty });

const TunnelArgs = Schema.Struct({
  environmentId: Schema.optionalKey(NonEmpty),
  port: Schema.optionalKey(NetworkPort),
  devServerId: Schema.optionalKey(NonEmpty),
  remoteHost: Schema.optionalKey(NonEmpty),
  label: Schema.optionalKey(NonEmpty),
});

type StartArgs = typeof StartArgs.Type;
type TunnelArgs = typeof TunnelArgs.Type;

export interface DevServerStartInput extends StartArgs {
  readonly cwd: string;
  readonly projectId?: string;
  readonly threadId: string;
}

export interface DevServerRow {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly url: string | null;
  readonly port: number | null;
  readonly cwd: string;
  /** Such as the crash Scuttle restarted it from. */
  readonly notice?: string;
  readonly error?: string;
  readonly reused?: boolean;
}

export interface TunnelRow {
  readonly id: string;
  readonly label: string;
  readonly status: string;
  readonly localUrl: string;
  readonly error?: string;
  readonly reused?: boolean;
}

export interface DevServerLogLines {
  readonly lines: ReadonlyArray<{ readonly stream: string; readonly text: string }>;
  readonly truncated: boolean;
}

export interface DevServerMcpDeps {
  readonly startDevServer: (input: DevServerStartInput) => Promise<DevServerRow>;
  readonly listDevServers: () => Promise<ReadonlyArray<DevServerRow>>;
  readonly listTunnels: () => Promise<ReadonlyArray<TunnelRow>>;
  readonly devServerLogs: (id: string, tail?: number) => Promise<DevServerLogLines>;
  readonly stopDevServer: (id: string) => Promise<{ readonly id: string; readonly status: string }>;
  readonly openTunnel: (input: TunnelArgs) => Promise<TunnelRow>;
  readonly threadContext: (
    threadId: string,
  ) => { readonly projectId?: string; readonly cwd: string } | null;
}

const idProp = {
  type: "string",
  minLength: 1,
  description: "Dev server id from scuttle_dev_server_list.",
};
const portProp = { type: "integer", minimum: 1, maximum: 65535 };

export const DEV_SERVER_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_dev_server_start",
    title: "Start Dev Server",
    description:
      "Start a dev server under Scuttle, or reuse the one already running for this folder, name, command, or port. Always use this, never a background shell command: that dies when Scuttle restarts or at its time limit. Scuttle keeps this one up between turns, starts it again after a crash or a Scuttle restart, and stops it when this thread is archived or deleted, or its worker settles.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", minLength: 1, maxLength: 2000 },
        cwd: { type: "string", minLength: 1, description: "Defaults to this thread's folder." },
        name: { type: "string", minLength: 1, maxLength: 64 },
        port: {
          ...portProp,
          description:
            "Port the server listens on. Sent as PORT; give it so the URL stays the same after a restart.",
        },
        env: { type: "object", additionalProperties: { type: "string" } },
        reuseExisting: { type: "boolean", description: "Default true." },
      },
      required: ["command"],
    },
  },
  {
    name: "scuttle_dev_server_list",
    title: "List Dev Servers",
    description:
      "List the dev servers Scuttle manages (id, name, status, url, port, cwd, plus notice or error after a crash) and open tunnels (id, label, status, localUrl).",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_dev_server_logs",
    title: "Dev Server Logs",
    description: "Read the latest output lines of a managed dev server, as `stream: text`.",
    inputSchema: {
      type: "object",
      properties: {
        id: idProp,
        tail: { type: "integer", minimum: 1, maximum: 500, description: "Default 200." },
      },
      required: ["id"],
    },
  },
  {
    name: "scuttle_dev_server_stop",
    title: "Stop Dev Server",
    description: "Stop a managed dev server.",
    inputSchema: { type: "object", properties: { id: idProp }, required: ["id"] },
  },
  {
    name: "scuttle_dev_server_tunnel",
    title: "Open Tunnel",
    description:
      "Open, or reuse, a tunnel to a port and get a link the user can click. `environmentId` comes from scuttle_environment_links and tunnels a port on that linked machine; omit it to tunnel a port on this machine. Give `port`, or `devServerId` to tunnel a managed dev server. Paste the returned `markdown` to the user.",
    inputSchema: {
      type: "object",
      properties: {
        environmentId: { type: "string", minLength: 1 },
        port: portProp,
        devServerId: { type: "string", minLength: 1 },
        remoteHost: { type: "string", minLength: 1, maxLength: 255 },
        label: { type: "string", minLength: 1, maxLength: 80 },
      },
      required: [],
    },
  },
];

export const DEV_SERVER_MCP_TOOL_NAMES = DEV_SERVER_MCP_TOOLS.map((tool) => tool.name);

const problemOf = ({ notice, error }: DevServerRow) => omitUndefined({ notice, error });

const startServer = async (
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: DevServerMcpDeps,
) => {
  const parsed = Schema.decodeUnknownSync(StartArgs)(args);
  const context = deps.threadContext(session.threadId);
  const cwd = parsed.cwd ?? context?.cwd;
  if (cwd === undefined) {
    throw new Error("cwd is required: this thread has no folder to default to.");
  }

  const projectId = context?.projectId ?? session.projectId;
  const server = await deps.startDevServer({
    ...parsed,
    cwd,
    threadId: session.threadId,
    ...(projectId === "" ? {} : { projectId }),
  });
  const started = server.status === "starting";

  return {
    id: server.id,
    name: server.name,
    status: server.status,
    url: server.url,
    port: server.port,
    reused: server.reused ?? false,
    ...problemOf(server),
    ...(started ? { next: "Call scuttle_dev_server_logs to watch it start." } : {}),
  };
};

const listAll = async (deps: DevServerMcpDeps) => {
  const [servers, tunnels] = await Promise.all([deps.listDevServers(), deps.listTunnels()]);

  return {
    servers: servers.map((server) => ({
      id: server.id,
      name: server.name,
      status: server.status,
      url: server.url,
      port: server.port,
      cwd: server.cwd,
      ...problemOf(server),
    })),
    tunnels: tunnels.map(({ id, label, status, localUrl }) => ({ id, label, status, localUrl })),
  };
};

const readLogs = async (args: Record<string, unknown>, deps: DevServerMcpDeps) => {
  const { id, tail } = Schema.decodeUnknownSync(LogsArgs)(args);
  const logs = await deps.devServerLogs(id, tail);

  return {
    id,
    lines: logs.lines.map((line) => `${line.stream}: ${line.text}`),
    truncated: logs.truncated,
  };
};

const openTunnel = async (args: Record<string, unknown>, deps: DevServerMcpDeps) => {
  const tunnel = await deps.openTunnel(Schema.decodeUnknownSync(TunnelArgs)(args));

  return {
    id: tunnel.id,
    status: tunnel.status,
    localUrl: tunnel.localUrl,
    reused: tunnel.reused ?? false,
    markdown: `[${tunnel.label}](${tunnel.localUrl})`,
    ...(tunnel.status === "error" ? { error: tunnel.error ?? "Tunnel failed to open." } : {}),
    note: "Paste `markdown` to the user so they can click it.",
  };
};

export const dispatchDevServerMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: DevServerMcpDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_dev_server_start":
      return await startServer(args, session, deps);
    case "scuttle_dev_server_list":
      return await listAll(deps);
    case "scuttle_dev_server_logs":
      return await readLogs(args, deps);
    case "scuttle_dev_server_stop": {
      const { id } = Schema.decodeUnknownSync(IdArgs)(args);
      return await deps.stopDevServer(id);
    }
    case "scuttle_dev_server_tunnel":
      return await openTunnel(args, deps);
    default:
      throw new Error(`Unknown dev server tool: ${name}`);
  }
};
