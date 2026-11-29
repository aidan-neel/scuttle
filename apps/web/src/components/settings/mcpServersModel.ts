import type {
  CreateExternalMcpServerInput,
  ExternalMcpServer,
  ExternalMcpTransport,
  UpdateExternalMcpServerInput,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export interface McpServerDraft {
  readonly name: string;
  readonly transport: ExternalMcpTransport;
  readonly command: string;
  readonly argsText: string;
  readonly envText: string;
  readonly url: string;
  readonly headersText: string;
  readonly projectId: ProjectId | null;
  readonly enabled: boolean;
}

export const emptyMcpDraft = (): McpServerDraft => ({
  name: "",
  transport: "stdio",
  command: "",
  argsText: "",
  envText: "",
  url: "",
  headersText: "",
  projectId: null,
  enabled: true,
});

const formatPairs = (record: Readonly<Record<string, string>>, sep: "=" | ": "): string =>
  Object.entries(record)
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");

export const draftFromMcpServer = (server: ExternalMcpServer): McpServerDraft => ({
  name: server.name,
  transport: server.transport,
  command: server.command ?? "",
  argsText: server.args.join(" "),
  envText: formatPairs(server.env, "="),
  url: server.url ?? "",
  headersText: formatPairs(server.headers, ": "),
  projectId: server.projectId ?? null,
  enabled: server.enabled,
});

export const splitArgs = (text: string): ReadonlyArray<string> => {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== null) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < text.length) {
        i += 1;
        current += text[i]!;
      } else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
};

export const parseKeyValueLines = (text: string, separator: "=" | ":"): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf(separator);
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key.length > 0) out[key] = value;
  }
  return out;
};

export type McpDraftResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

export const buildMcpCreateInput = (
  draft: McpServerDraft,
): McpDraftResult<CreateExternalMcpServerInput> => {
  const name = draft.name.trim();
  if (!name) return { ok: false, message: "Enter a server name." };
  if (name.toLowerCase() === "scuttle") {
    return { ok: false, message: '"scuttle" is reserved for the built-in MCP server.' };
  }
  if (draft.transport === "stdio") {
    const command = draft.command.trim();
    if (!command)
      return { ok: false, message: "Enter a command to run (for example: npx or uvx)." };
    return {
      ok: true,
      value: {
        name,
        transport: "stdio",
        command,
        args: [...splitArgs(draft.argsText)],
        env: parseKeyValueLines(draft.envText, "="),
        enabled: draft.enabled,
        projectId: draft.projectId,
      },
    };
  }
  const url = draft.url.trim();
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, message: "Enter an http:// or https:// URL." };
  }
  return {
    ok: true,
    value: {
      name,
      transport: "http",
      url,
      headers: parseKeyValueLines(draft.headersText, ":"),
      enabled: draft.enabled,
      projectId: draft.projectId,
    },
  };
};

export const buildMcpUpdateInput = (
  draft: McpServerDraft,
): McpDraftResult<UpdateExternalMcpServerInput> => {
  const built = buildMcpCreateInput(draft);
  if (!built.ok) return built;
  const v = built.value;
  return {
    ok: true,
    value: {
      name: v.name,
      transport: v.transport,
      command: v.transport === "stdio" ? (v.command ?? null) : null,
      args: v.args ?? [],
      env: v.env ?? {},
      url: v.transport === "http" ? (v.url ?? null) : null,
      headers: v.headers ?? {},
      enabled: v.enabled ?? true,
      projectId: v.projectId ?? null,
    },
  };
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const toStringMap = (v: unknown): Record<string, string> => {
  if (!isRecord(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = val;
  }
  return out;
};

export const parseMcpServersJson = (
  raw: string,
  projectId: ProjectId | null,
): McpDraftResult<ReadonlyArray<CreateExternalMcpServerInput>> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: 'Paste valid JSON (for example, { "mcpServers": { ... } }).' };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: "JSON root must be an object." };
  }
  const container = isRecord(parsed.mcpServers) ? parsed.mcpServers : parsed;
  const entries = Object.entries(container);
  if (entries.length === 0) {
    return { ok: false, message: "No MCP servers found in that JSON." };
  }
  const items: CreateExternalMcpServerInput[] = [];
  for (const [rawName, cfg] of entries) {
    const name = rawName.trim();
    if (!name || name.toLowerCase() === "scuttle" || !isRecord(cfg)) continue;
    const url = typeof cfg.url === "string" ? cfg.url.trim() : "";
    const command = typeof cfg.command === "string" ? cfg.command.trim() : "";
    if (url.length > 0) {
      items.push({
        name,
        transport: "http",
        url,
        headers: toStringMap(cfg.headers ?? cfg.http_headers),
        enabled: cfg.disabled === true ? false : true,
        projectId,
      });
    } else if (command.length > 0) {
      const args = Array.isArray(cfg.args)
        ? cfg.args.filter((a): a is string => typeof a === "string")
        : [];
      items.push({
        name,
        transport: "stdio",
        command,
        args,
        env: toStringMap(cfg.env),
        enabled: cfg.disabled === true ? false : true,
        projectId,
      });
    }
  }
  if (items.length === 0) {
    return {
      ok: false,
      message: "Each entry needs either a command (stdio) or a url (http).",
    };
  }
  return { ok: true, value: items };
};
