import type { Database } from "bun:sqlite";
import type {
  CreateExternalMcpServerInput,
  ExternalMcpServer,
  ExternalMcpTransport,
  TestExternalMcpServerResult,
  UpdateExternalMcpServerInput,
} from "@scuttle/contracts";
import { McpServerId, ProjectId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import { StdioJsonRpcProcess } from "../providers/stdioJsonRpc.ts";
import * as EventBus from "./EventBus.ts";

export type ExternalMcpErrorReason = "invalid" | "not-found" | "conflict";

export class ExternalMcpError extends Schema.TaggedError<ExternalMcpError>()("ExternalMcpError", {
  reason: Schema.Literals(["invalid", "not-found", "conflict"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
  get httpStatus(): number {
    if (this.reason === "not-found") return 404;
    if (this.reason === "conflict") return 409;
    return 400;
  }
}

interface McpRow {
  readonly id: string;
  readonly name: string;
  readonly transport: string;
  readonly command: string | null;
  readonly args_json: string;
  readonly env_json: string;
  readonly url: string | null;
  readonly headers_json: string;
  readonly enabled: number;
  readonly project_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const COLS =
  "id, name, transport, command, args_json, env_json, url, headers_json, enabled, project_id, created_at, updated_at";

const parseStringArray = (raw: string): ReadonlyArray<string> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
};

const parseStringRecord = (raw: string): Record<string, string> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
};

const rowToServer = (row: McpRow): ExternalMcpServer => ({
  id: McpServerId.make(row.id),
  name: row.name,
  transport: row.transport === "http" ? "http" : "stdio",
  ...(row.command ? { command: row.command } : {}),
  args: [...parseStringArray(row.args_json)],
  env: parseStringRecord(row.env_json),
  ...(row.url ? { url: row.url } : {}),
  headers: parseStringRecord(row.headers_json),
  enabled: row.enabled === 1,
  scope: row.project_id ? "project" : "global",
  ...(row.project_id ? { projectId: ProjectId.make(row.project_id) } : {}),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

const validateServerShape = (shape: {
  readonly name: string;
  readonly transport: ExternalMcpTransport;
  readonly command?: string | undefined;
  readonly url?: string | undefined;
}): string | null => {
  const name = shape.name.trim();
  if (!NAME_PATTERN.test(name)) {
    return "Server name must start with a letter or number and contain only letters, numbers, dots, underscores, or hyphens.";
  }
  if (name.toLowerCase() === "scuttle") {
    return 'Server name "scuttle" is reserved for the built-in Scuttle MCP server.';
  }
  if (shape.transport === "stdio") {
    if (!shape.command?.trim()) return "Stdio MCP servers require a command.";
  } else {
    const rawUrl = shape.url?.trim() ?? "";
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return "HTTP MCP server URL must start with http:// or https://.";
      }
    } catch {
      return "HTTP MCP servers require a valid http:// or https:// URL.";
    }
  }
  return null;
};

export const listEnabledExternalMcpServers = (
  db: Database,
  projectId?: string,
): ReadonlyArray<ExternalMcpServer> => {
  const rows = projectId
    ? db
        .query<McpRow, [string]>(
          `SELECT ${COLS} FROM external_mcp_servers
           WHERE enabled = 1 AND (project_id IS NULL OR project_id = ?)
           ORDER BY CASE WHEN project_id IS NULL THEN 0 ELSE 1 END ASC, name ASC`,
        )
        .all(projectId)
    : db
        .query<McpRow, []>(
          `SELECT ${COLS} FROM external_mcp_servers
           WHERE enabled = 1 AND project_id IS NULL
           ORDER BY name ASC`,
        )
        .all();
  const byName = new Map<string, ExternalMcpServer>();
  for (const row of rows) {
    const server = rowToServer(row);
    byName.set(server.name, server);
  }
  return [...byName.values()];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseSseFirstJson = (text: string): unknown => {
  const lines = text.split(/\r?\n/);
  let dataLines: string[] = [];
  for (const line of lines) {
    if (line.length === 0 && dataLines.length > 0) {
      const raw = dataLines.join("\n").trim();
      dataLines = [];
      if (raw && raw !== "[DONE]") {
        try {
          return JSON.parse(raw);
        } catch {}
      }
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length > 0) {
    try {
      return JSON.parse(dataLines.join("\n").trim());
    } catch {}
  }
  return null;
};

const parseToolsFromResult = (res: unknown): ReadonlyArray<string> => {
  if (!isObject(res) || !Array.isArray(res.tools)) return [];
  const names: string[] = [];
  for (const tool of res.tools) {
    if (isObject(tool) && typeof tool.name === "string" && tool.name.length > 0) {
      names.push(tool.name);
    }
  }
  return names;
};

const INIT_PARAMS = {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "scuttle", version: "0.1.0" },
};

const extractServerName = (res: unknown): string | undefined => {
  const info = isObject(res) && isObject(res.serverInfo) ? res.serverInfo : undefined;
  return typeof info?.name === "string" ? info.name : undefined;
};

const okProbe = (
  serverName: string | undefined,
  tools: ReadonlyArray<string>,
  startedAt: number,
): TestExternalMcpServerResult => ({
  ok: true,
  ...(serverName ? { serverName } : {}),
  toolCount: tools.length,
  tools: [...tools],
  latencyMs: Math.max(0, Date.now() - startedAt),
});

const failProbe = (error: string, startedAt: number): TestExternalMcpServerResult => ({
  ok: false,
  toolCount: 0,
  tools: [],
  latencyMs: Math.max(0, Date.now() - startedAt),
  error,
});

const testHttpServer = async (
  server: ExternalMcpServer,
  startedAt: number,
): Promise<TestExternalMcpServerResult> => {
  const url = server.url ?? "";
  const baseHeaders: Record<string, string> = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    ...server.headers,
  };
  let sessionId: string | null = null;

  const rpcPost = async (body: Record<string, unknown>): Promise<unknown> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { ...baseHeaders, ...(sessionId ? { "mcp-session-id": sessionId } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    sessionId = res.headers.get("mcp-session-id") ?? sessionId;
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
    const text = await res.text();
    if (!text.trim()) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    return ct.includes("text/event-stream") ? parseSseFirstJson(text) : JSON.parse(text);
  };

  try {
    const initResp = await rpcPost({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: INIT_PARAMS,
    });
    if (isObject(initResp) && isObject(initResp.error)) {
      throw new Error(String(initResp.error.message ?? "MCP initialize failed."));
    }
    const initResult = isObject(initResp) && isObject(initResp.result) ? initResp.result : null;
    await rpcPost({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => null);
    const listResp = await rpcPost({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const tools =
      isObject(listResp) && isObject(listResp.result) ? parseToolsFromResult(listResp.result) : [];
    return okProbe(extractServerName(initResult), tools, startedAt);
  } catch (error) {
    return failProbe(error instanceof Error ? error.message : String(error), startedAt);
  }
};

const testStdioServer = async (
  server: ExternalMcpServer,
  startedAt: number,
): Promise<TestExternalMcpServerResult> => {
  const rpc = new StdioJsonRpcProcess({
    command: server.command ?? "",
    args: server.args,
    cwd: process.cwd(),
    env: server.env,
  });
  try {
    const initRes = await rpc.request("initialize", INIT_PARAMS, 8_000);
    rpc.notify("notifications/initialized");
    const listRes = await rpc.request("tools/list", {}, 8_000).catch(() => null);
    return okProbe(extractServerName(initRes), parseToolsFromResult(listRes), startedAt);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const stderr = rpc.stderr.trim();
    return failProbe(stderr ? `${detail} (${stderr.slice(0, 200)})` : detail, startedAt);
  } finally {
    rpc.kill();
  }
};

export interface ExternalMcpServiceShape {
  readonly list: (projectId?: string) => Effect.Effect<ReadonlyArray<ExternalMcpServer>>;
  readonly create: (
    input: CreateExternalMcpServerInput,
  ) => Effect.Effect<ExternalMcpServer, ExternalMcpError>;
  readonly update: (
    id: McpServerId,
    input: UpdateExternalMcpServerInput,
  ) => Effect.Effect<ExternalMcpServer, ExternalMcpError>;
  readonly remove: (id: McpServerId) => Effect.Effect<void, ExternalMcpError>;
  readonly testConnection: (
    id: McpServerId,
  ) => Effect.Effect<TestExternalMcpServerResult, ExternalMcpError>;
}

export class ExternalMcpService extends Context.Service<
  ExternalMcpService,
  ExternalMcpServiceShape
>()("scuttle/server/ExternalMcpService") {}

const makeService = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const eventBus = yield* EventBus.EventBus;

  const readById = (id: McpServerId): ExternalMcpServer | null => {
    const row = db
      .query<McpRow, [string]>(`SELECT ${COLS} FROM external_mcp_servers WHERE id = ?`)
      .get(id);
    return row ? rowToServer(row) : null;
  };

  const list = Effect.fn("ExternalMcpService.list")(function* (projectId?: string) {
    return yield* Effect.sync(() => {
      const rows = projectId
        ? db
            .query<McpRow, [string]>(
              `SELECT ${COLS} FROM external_mcp_servers
               WHERE project_id IS NULL OR project_id = ?
               ORDER BY CASE WHEN project_id IS NULL THEN 0 ELSE 1 END ASC, name ASC`,
            )
            .all(projectId)
        : db
            .query<McpRow, []>(
              `SELECT ${COLS} FROM external_mcp_servers
               ORDER BY CASE WHEN project_id IS NULL THEN 0 ELSE 1 END ASC, name ASC`,
            )
            .all();
      return rows.map(rowToServer);
    });
  });

  const create = Effect.fn("ExternalMcpService.create")(function* (
    input: CreateExternalMcpServerInput,
  ) {
    const name = input.name.trim();
    const err = validateServerShape({
      name,
      transport: input.transport,
      command: input.command,
      url: input.url,
    });
    if (err) return yield* Effect.fail(new ExternalMcpError({ reason: "invalid", detail: err }));

    const id = McpServerId.make(crypto.randomUUID());
    const now = new Date().toISOString();
    const projectId = input.projectId ?? null;
    try {
      db.query(
        `INSERT INTO external_mcp_servers
         (id, name, transport, command, args_json, env_json, url, headers_json, enabled, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        name,
        input.transport,
        input.transport === "stdio" ? (input.command?.trim() ?? null) : null,
        JSON.stringify(input.args ?? []),
        JSON.stringify(input.env ?? {}),
        input.transport === "http" ? (input.url?.trim() ?? null) : null,
        JSON.stringify(input.headers ?? {}),
        input.enabled === false ? 0 : 1,
        projectId,
        now,
        now,
      );
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      if (msg.includes("UNIQUE")) {
        return yield* Effect.fail(
          new ExternalMcpError({
            reason: "conflict",
            detail: `An MCP server named "${name}" already exists in this scope.`,
          }),
        );
      }
      return yield* Effect.fail(new ExternalMcpError({ reason: "invalid", detail: msg }));
    }
    const created = readById(id)!;
    eventBus.publishSync({ kind: "mcpServer.upserted", server: created });
    return created;
  });

  const update = Effect.fn("ExternalMcpService.update")(function* (
    id: McpServerId,
    input: UpdateExternalMcpServerInput,
  ) {
    const existing = readById(id);
    if (!existing) {
      return yield* Effect.fail(
        new ExternalMcpError({ reason: "not-found", detail: `MCP server "${id}" was not found.` }),
      );
    }
    const nextName = input.name !== undefined ? input.name.trim() : existing.name;
    const nextTransport = input.transport ?? existing.transport;
    const nextCommand =
      input.command === null ? undefined : (input.command?.trim() ?? existing.command);
    const nextUrl = input.url === null ? undefined : (input.url?.trim() ?? existing.url);
    const err = validateServerShape({
      name: nextName,
      transport: nextTransport,
      command: nextCommand,
      url: nextUrl,
    });
    if (err) return yield* Effect.fail(new ExternalMcpError({ reason: "invalid", detail: err }));

    const nextArgs = input.args ?? existing.args;
    const nextEnv = input.env ?? existing.env;
    const nextHeaders = input.headers ?? existing.headers;
    const nextEnabled = input.enabled ?? existing.enabled;
    const nextProjectId =
      input.projectId === undefined ? (existing.projectId ?? null) : input.projectId;
    const now = new Date().toISOString();
    try {
      db.query(
        `UPDATE external_mcp_servers
         SET name = ?, transport = ?, command = ?, args_json = ?, env_json = ?,
             url = ?, headers_json = ?, enabled = ?, project_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        nextName,
        nextTransport,
        nextTransport === "stdio" ? (nextCommand ?? null) : null,
        JSON.stringify(nextArgs),
        JSON.stringify(nextEnv),
        nextTransport === "http" ? (nextUrl ?? null) : null,
        JSON.stringify(nextHeaders),
        nextEnabled ? 1 : 0,
        nextProjectId,
        now,
        id,
      );
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : String(cause);
      if (msg.includes("UNIQUE")) {
        return yield* Effect.fail(
          new ExternalMcpError({
            reason: "conflict",
            detail: `An MCP server named "${nextName}" already exists in this scope.`,
          }),
        );
      }
      return yield* Effect.fail(new ExternalMcpError({ reason: "invalid", detail: msg }));
    }
    const updated = readById(id)!;
    eventBus.publishSync({ kind: "mcpServer.upserted", server: updated });
    return updated;
  });

  const remove = Effect.fn("ExternalMcpService.remove")(function* (id: McpServerId) {
    const existing = readById(id);
    if (!existing) {
      return yield* Effect.fail(
        new ExternalMcpError({ reason: "not-found", detail: `MCP server "${id}" was not found.` }),
      );
    }
    db.query("DELETE FROM external_mcp_servers WHERE id = ?").run(id);
    eventBus.publishSync({ kind: "mcpServer.deleted", serverId: id });
  });

  const testConnection = Effect.fn("ExternalMcpService.testConnection")(function* (
    id: McpServerId,
  ) {
    const existing = readById(id);
    if (!existing) {
      return yield* Effect.fail(
        new ExternalMcpError({ reason: "not-found", detail: `MCP server "${id}" was not found.` }),
      );
    }
    const startedAt = Date.now();
    return yield* Effect.promise(() =>
      existing.transport === "http"
        ? testHttpServer(existing, startedAt)
        : testStdioServer(existing, startedAt),
    );
  });

  return ExternalMcpService.of({ list, create, update, remove, testConnection });
});

export const layer = Layer.effect(ExternalMcpService, makeService);
