import { type ExternalMcpServer, ExternalMcpTransport } from "@scuttle/contracts";
import { McpServerId, ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ExternalMcpService } from "../services/ExternalMcpService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const STORED = { stored: true } as const;

const SecretValue = Schema.Union([
  Schema.String,
  Schema.Struct({ stored: Schema.Literal(true) }),
  Schema.Struct({ secretRef: Schema.String }),
  Schema.Null,
]);
type SecretValue = typeof SecretValue.Type;

const SecretRecord = Schema.Record(Schema.String, SecretValue);
const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const ReadArgs = Schema.Struct({ projectId: Schema.optionalKey(NonEmpty) });

const UpdateArgs = Schema.Struct({
  action: Schema.Literals(["add", "update", "remove"]),
  serverId: Schema.optionalKey(NonEmpty),
  name: Schema.optionalKey(NonEmpty),
  rename: Schema.optionalKey(NonEmpty),
  transport: Schema.optionalKey(ExternalMcpTransport),
  command: Schema.optionalKey(NonEmpty),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  url: Schema.optionalKey(NonEmpty),
  env: Schema.optionalKey(SecretRecord),
  headers: Schema.optionalKey(SecretRecord),
  enabled: Schema.optionalKey(Schema.Boolean),
  scope: Schema.optionalKey(Schema.Literals(["global", "project"])),
});
type UpdateArgs = typeof UpdateArgs.Type;

const secretValueSchema = {
  anyOf: [
    { type: "string" },
    { type: "object", properties: { stored: { const: true } }, required: ["stored"] },
    { type: "object", properties: { secretRef: { type: "string" } }, required: ["secretRef"] },
    { type: "null" },
  ],
};

export const EXTERNAL_MCP_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_mcp_servers_read",
    title: "Read MCP Servers",
    description:
      'List the MCP servers Scuttle\'s agents can use: global ones and those scoped to this project (or `projectId`). Stored env and header values are never shown; each appears as { "stored": true }.',
    inputSchema: { type: "object", properties: { projectId: { type: "string" } }, required: [] },
  },
  {
    name: "scuttle_mcp_server_update",
    title: "Update MCP Server",
    description:
      "Add, update, or remove an MCP server for Scuttle's agents. Find a server by `serverId` or `name`. `scope` 'project' (default for add) ties a new server to the current project; 'global' shares it. `env` and `headers` patch the stored maps: a string sets a value, { \"secretRef\": \"...\" } from scuttle_request_secret sets a secret without it ever appearing in chat, { \"stored\": true } keeps the stored value, null removes the key, and keys you leave out stay as they are. Never put a raw secret in a string value; request it with scuttle_request_secret. Use `rename` to change a server's name. New and changed servers apply to new agent sessions.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["add", "update", "remove"] },
        serverId: { type: "string" },
        name: { type: "string" },
        rename: { type: "string" },
        transport: { type: "string", enum: ["stdio", "http"] },
        command: { type: "string" },
        args: { type: "array", items: { type: "string" } },
        url: { type: "string" },
        env: { type: "object", additionalProperties: secretValueSchema },
        headers: { type: "object", additionalProperties: secretValueSchema },
        enabled: { type: "boolean" },
        scope: { type: "string", enum: ["global", "project"] },
      },
      required: ["action"],
    },
  },
];

export const EXTERNAL_MCP_MCP_TOOL_NAMES = EXTERNAL_MCP_MCP_TOOLS.map((tool) => tool.name);

const redact = (values: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.keys(values).map((key) => [key, STORED]));

export const redactExternalMcpServer = (server: ExternalMcpServer) => ({
  ...server,
  env: redact(server.env),
  headers: redact(server.headers),
});

const applySecretPatch = async (
  existing: Readonly<Record<string, string>>,
  patch: Readonly<Record<string, SecretValue>> | undefined,
  field: string,
  consume: (ref: string) => Promise<string>,
): Promise<Record<string, string> | undefined> => {
  if (patch === undefined) return undefined;
  const next: Record<string, string> = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete next[key];
      continue;
    }
    if (typeof value === "string") {
      next[key] = value;
      continue;
    }
    if ("secretRef" in value) {
      next[key] = await consume(value.secretRef);
      continue;
    }
    if (!(key in existing)) {
      throw new Error(`${field}.${key} has no stored value to keep. Set it or remove the key.`);
    }
  }

  return next;
};

export const dispatchExternalMcpMcpTool = async (
  name: string,
  rawArgs: Record<string, unknown>,
  session: McpSessionContext,
  deps: {
    readonly servers: ExternalMcpService["Service"];
    readonly consumeSecret: (ref: string, projectId: string) => Promise<string>;
  },
): Promise<unknown> => {
  const run = Effect.runPromise;
  if (name === "scuttle_mcp_servers_read") {
    const input = Schema.decodeUnknownSync(ReadArgs)(rawArgs);
    const servers = await run(deps.servers.list(input.projectId ?? session.projectId));
    return { servers: servers.map(redactExternalMcpServer) };
  }
  if (name !== "scuttle_mcp_server_update") {
    throw new Error(`Unknown MCP server tool: ${name}`);
  }

  const input = Schema.decodeUnknownSync(UpdateArgs)(rawArgs);
  const consume = (ref: string) => deps.consumeSecret(ref, session.projectId);
  if (input.action === "add") return addServer(input, session, deps.servers, consume);

  const all = await run(deps.servers.list(session.projectId));
  const target = all.find((server) =>
    input.serverId ? server.id === input.serverId : server.name === input.name,
  );
  if (!target) {
    const names = all.map((server) => server.name).join(", ") || "none";
    throw new Error(
      `No MCP server matches ${input.serverId ? `id "${input.serverId}"` : `name "${input.name ?? ""}"`}. Known servers: ${names}.`,
    );
  }
  if (input.action === "remove") {
    await run(deps.servers.remove(McpServerId.make(target.id)));
    return { removed: true, serverId: target.id, name: target.name };
  }

  const env = await applySecretPatch(target.env, input.env, "env", consume);
  const headers = await applySecretPatch(target.headers, input.headers, "headers", consume);
  const updated = await run(
    deps.servers.update(McpServerId.make(target.id), {
      ...(input.rename ? { name: input.rename } : {}),
      ...(input.transport ? { transport: input.transport } : {}),
      ...(input.command ? { command: input.command } : {}),
      ...(input.args ? { args: input.args } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(env ? { env } : {}),
      ...(headers ? { headers } : {}),
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
      ...(input.scope
        ? { projectId: input.scope === "global" ? null : ProjectId.make(session.projectId) }
        : {}),
    }),
  );

  return { server: redactExternalMcpServer(updated) };
};

const addServer = async (
  input: UpdateArgs,
  session: McpSessionContext,
  servers: ExternalMcpService["Service"],
  consume: (ref: string) => Promise<string>,
) => {
  if (!input.name || !input.transport) {
    throw new Error("Adding an MCP server needs `name` and `transport` ('stdio' or 'http').");
  }
  const env = await applySecretPatch({}, input.env, "env", consume);
  const headers = await applySecretPatch({}, input.headers, "headers", consume);
  const created = await Effect.runPromise(
    servers.create({
      name: input.name,
      transport: input.transport,
      ...(input.command ? { command: input.command } : {}),
      ...(input.args ? { args: input.args } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(env ? { env } : {}),
      ...(headers ? { headers } : {}),
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
      projectId: input.scope === "global" ? null : ProjectId.make(session.projectId),
    }),
  );

  return { server: redactExternalMcpServer(created) };
};
