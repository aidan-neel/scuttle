import type { Database } from "bun:sqlite";
import {
  type CacheVersion,
  readResponseCacheVersion,
  sameResponseCacheVersion,
} from "../responseCache.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import { TOOL_SEARCH_NAME } from "./sessionTools.ts";

const DEFAULT_MAX_ENTRIES = 32;
const DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024;

/** Tools whose result depends only on SQLite state, live in-memory state, and the caller session. */
const READ_ONLY_CACHE_TOOLS: ReadonlySet<string> = new Set([
  "scuttle_thread_list",
  "scuttle_thread_read",
  "scuttle_thread_search",
  "scuttle_capabilities",
  "scuttle_perf_query",
  TOOL_SEARCH_NAME,
]);

export interface McpReadCacheLimits {
  readonly maxEntries?: number;
  readonly maxTotalBytes?: number;
}

/** Stores serialized MCP tool results until any database or live-state change invalidates them. */
export interface McpReadCache {
  readonly referencesRemote?: (args: Record<string, unknown>) => boolean;
  readonly lookup: (key: string) => string | null;
  readonly store: (key: string, json: string) => void;
}

interface CacheEntry {
  readonly json: string;
  readonly version: CacheVersion;
}

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  const entries = Object.entries(value).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const body = entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`);
  return `{${body.join(",")}}`;
};

export const isMcpReadCacheableTool = (tool: string): boolean => READ_ONLY_CACHE_TOOLS.has(tool);

/**
 * A cache hit is only valid for the tool, the canonical arguments, and every session field that
 * can change a response. `lastSeenAt` is deliberately excluded because it changes on every call.
 */
export const mcpReadToolCacheKey = (input: {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly session: McpSessionContext;
  readonly perfTrackingEnabled: boolean;
  readonly cache?: McpReadCache | undefined;
}): string | null => {
  if (!isMcpReadCacheableTool(input.tool)) return null;
  if (input.args.environmentId !== undefined || input.cache?.referencesRemote?.(input.args))
    return null;
  const { session } = input;
  const sessionKey = JSON.stringify([
    session.projectId,
    session.threadId,
    session.agentId ?? null,
    session.agentKind ?? null,
    session.delegationId ?? null,
    session.providerId ?? null,
    input.perfTrackingEnabled,
  ]);
  return `${input.tool}\u0000${sessionKey}\u0000${stableJson(input.args)}`;
};

export const makeMcpReadCache = (db: Database, limits: McpReadCacheLimits = {}): McpReadCache => {
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const entries = new Map<string, CacheEntry>();
  let totalBytes = 0;

  const forget = (key: string): void => {
    const entry = entries.get(key);
    if (entry === undefined) return;
    totalBytes -= entry.json.length;
    entries.delete(key);
  };

  const lookup = (key: string): string | null => {
    const entry = entries.get(key);
    if (entry === undefined) return null;
    const version = readResponseCacheVersion(db);
    if (version === null || !sameResponseCacheVersion(entry.version, version)) {
      forget(key);
      return null;
    }
    entries.delete(key);
    entries.set(key, entry);
    return entry.json;
  };

  const store = (key: string, json: string): void => {
    const version = readResponseCacheVersion(db);
    if (version === null) return;
    forget(key);
    entries.set(key, { json, version });
    totalBytes += json.length;
    while (entries.size > maxEntries || totalBytes > maxTotalBytes) {
      const oldest = entries.keys().next();
      if (oldest.done) return;
      forget(oldest.value);
    }
  };

  const referencesRemote = (args: Record<string, unknown>) => {
    const thread = args.threadId ?? args.childThreadId;
    if (
      typeof thread === "string" &&
      db.query("SELECT 1 FROM threads WHERE id = ? AND environment_id IS NOT NULL").get(thread)
    )
      return true;

    return (
      typeof args.delegationId === "string" &&
      db
        .query("SELECT 1 FROM agent_delegations WHERE id = ? AND environment_id IS NOT NULL")
        .get(args.delegationId) !== null
    );
  };

  return { lookup, store, referencesRemote };
};
