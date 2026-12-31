import type {
  WorktreeEnvChange,
  WorktreeEnvChangeKind,
  WorktreeEnvWarning,
  WorktreeSlot,
} from "@scuttle/contracts";
import {
  isLoopbackHost,
  mapRedisIndexes,
  parseRedisUrl,
  rewriteDatabaseUrl,
  withSlotSuffix,
} from "./envConnections.ts";
import { type EnvDocument, type EnvEntry, parseEnv } from "./envFile.ts";
import { isPortKey, mapPorts, readPort, rewriteLocalUrls } from "./envPorts.ts";

export interface EnvFileText {
  readonly path: string;
  readonly text: string;
}

export interface EnvRewriteResult {
  readonly files: ReadonlyArray<EnvFileText>;
  readonly changes: ReadonlyArray<WorktreeEnvChange>;
  readonly warnings: ReadonlyArray<WorktreeEnvWarning>;
}

const DATABASE_NAME_KEYS = new Set([
  "DB_NAME",
  "DB_DATABASE",
  "DATABASE_NAME",
  "POSTGRES_DB",
  "PGDATABASE",
  "MYSQL_DATABASE",
  "MARIADB_DATABASE",
  "MONGO_DB",
]);
const DATABASE_HOST_KEYS = new Set([
  "DB_HOST",
  "DATABASE_HOST",
  "POSTGRES_HOST",
  "PGHOST",
  "MYSQL_HOST",
  "MARIADB_HOST",
  "MONGO_HOST",
]);
const REDIS_INDEX_KEYS = new Set(["REDIS_DB", "REDIS_DATABASE", "REDIS_DB_INDEX"]);
const REDIS_HOST_KEYS = new Set(["REDIS_HOST", "REDISHOST"]);

const MESSAGES = {
  badPort: "Not a fixed port number, so it was copied unchanged.",
  tooManyPorts: "The project uses more ports than a worktree has. Some were copied unchanged.",
  undeclaredPort:
    "The URL moved to this worktree's ports, but no env file sets the port of the service it points at.",
  sharedDatabase: "Copied unchanged, so this worktree may share a database with the main checkout.",
  newDatabase:
    "Points at a database only this worktree uses. Create and migrate it in the setup script.",
  sharedRedis: "Copied unchanged, so this worktree may share Redis data with the main checkout.",
  redisWraps: "Redis has too few databases for every worktree, so another one may use this index.",
  redisNoIndex: "Redis is shared with the main checkout. Set REDIS_DB to give worktrees their own.",
  composeVariable: "The name uses a variable, so it was copied unchanged.",
} as const;

const hasVariable = (value: string) => value.includes("$");

const composeName = (value: string, slot: number): string =>
  `${value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")}_slot_${slot}`.replace(/^_/, "");

const pointsAway = (entries: ReadonlyArray<EnvEntry>, hostKeys: ReadonlySet<string>): boolean =>
  entries.some(({ key, value }) => hostKeys.has(key) && !isLoopbackHost(value));

const planRewrite = (
  documents: ReadonlyArray<{ readonly path: string; readonly document: EnvDocument }>,
  slot: Pick<WorktreeSlot, "slot" | "port" | "portCount">,
) => {
  const all = documents.flatMap(({ path, document }) =>
    document.entries().map((entry) => ({ file: path, ...entry })),
  );
  const ports = mapPorts(all, slot);
  const redis = mapRedisIndexes(
    all.flatMap(({ key, value }) => {
      if (REDIS_INDEX_KEYS.has(key)) return /^\d+$/.test(value) ? [Number(value)] : [];
      const url = parseRedisUrl(value);
      return url.kind === "local" ? [url.index] : [];
    }),
    slot.slot,
  );
  // A database a URL keeps using must keep its name in keys like POSTGRES_DB too.
  const keptDatabases = new Set(
    all.flatMap(({ value }) => {
      const result = rewriteDatabaseUrl(value, slot.slot);
      return (result.kind === "shared" || result.kind === "schema") && result.database !== null
        ? [result.database]
        : [];
    }),
  );
  return { ports, redis, keptDatabases };
};

/**
 * Moves the ports, local URLs, databases, Redis index and Compose name in copied env files to ones
 * only this slot uses. Reports name keys, never values.
 */
export const rewriteEnvFiles = (
  files: ReadonlyArray<EnvFileText>,
  slot: Pick<WorktreeSlot, "slot" | "port" | "portCount">,
): EnvRewriteResult => {
  const documents = files.map(({ path, text }) => ({ path, document: parseEnv(text) }));
  const { ports, redis, keptDatabases } = planRewrite(documents, slot);
  const changes: WorktreeEnvChange[] = [];
  const warnings: WorktreeEnvWarning[] = [];

  const rewriteFile = (file: string, document: EnvDocument): string => {
    const entries = document.entries();
    const remoteDatabase = pointsAway(entries, DATABASE_HOST_KEYS);
    const remoteRedis = pointsAway(entries, REDIS_HOST_KEYS);
    const warn = (key: string, message: string) => void warnings.push({ file, key, message });

    const change = (entry: EnvEntry, kind: WorktreeEnvChangeKind, value: string): string => {
      if (value !== entry.value) changes.push({ file, key: entry.key, kind });
      return value;
    };

    const rewritePort = (entry: EnvEntry): string => {
      const original = readPort(entry.value);
      if (original === null) {
        if (!["", "0"].includes(entry.value)) warn(entry.key, MESSAGES.badPort);
        return entry.value;
      }
      return change(entry, "port", String(ports.get(original) ?? original));
    };

    const rewriteRedisIndex = (entry: EnvEntry, index: number, format: (n: number) => string) => {
      if (redis.isShared) warn(entry.key, MESSAGES.redisWraps);
      return change(entry, "redis", format(redis.get(index)));
    };

    const rewriteDatabaseName = (entry: EnvEntry): string => {
      if (entry.value === "" || hasVariable(entry.value)) return entry.value;
      if (keptDatabases.has(entry.value)) return entry.value;
      if (remoteDatabase) {
        warn(entry.key, MESSAGES.sharedDatabase);
        return entry.value;
      }
      warn(entry.key, MESSAGES.newDatabase);
      return change(entry, "database", withSlotSuffix(entry.value, slot.slot));
    };

    const rewriteValue = (entry: EnvEntry): string => {
      const database = rewriteDatabaseUrl(entry.value, slot.slot);
      if (database.kind === "shared") {
        warn(entry.key, MESSAGES.sharedDatabase);
        return entry.value;
      }
      if (database.kind !== "none") {
        warn(entry.key, MESSAGES.newDatabase);
        return change(entry, "database", database.value);
      }
      const redisUrl = parseRedisUrl(entry.value);
      if (redisUrl.kind === "shared") {
        warn(entry.key, MESSAGES.sharedRedis);
        return entry.value;
      }
      if (redisUrl.kind === "local") {
        return rewriteRedisIndex(entry, redisUrl.index, redisUrl.withIndex);
      }
      const url = rewriteLocalUrls(entry.value, ports);
      if (url.undeclared) warn(entry.key, MESSAGES.undeclaredPort);
      return change(entry, "url", url.value);
    };

    const rewriteEntry = (entry: EnvEntry): string => {
      const { key, value } = entry;
      if (isPortKey(key)) return rewritePort(entry);
      if (key === "COMPOSE_PROJECT_NAME" && value !== "") {
        if (!hasVariable(value)) return change(entry, "compose", composeName(value, slot.slot));
        warn(key, MESSAGES.composeVariable);
        return value;
      }
      if (REDIS_INDEX_KEYS.has(key) && /^\d+$/.test(value)) {
        if (!remoteRedis) return rewriteRedisIndex(entry, Number(value), String);
        warn(key, MESSAGES.sharedRedis);
        return value;
      }
      if (DATABASE_NAME_KEYS.has(key)) return rewriteDatabaseName(entry);
      return rewriteValue(entry);
    };

    const redisHost = entries.find((entry) => REDIS_HOST_KEYS.has(entry.key));
    if (redisHost !== undefined && !entries.some((entry) => REDIS_INDEX_KEYS.has(entry.key))) {
      warn(redisHost.key, MESSAGES.redisNoIndex);
    }
    return document.rewrite(rewriteEntry);
  };

  const rewritten = documents.map(({ path, document }) => ({
    path,
    text: rewriteFile(path, document),
  }));
  const [first] = files;
  if (ports.isFull && first !== undefined) {
    warnings.push({ file: first.path, message: MESSAGES.tooManyPorts });
  }
  return { files: rewritten, changes, warnings };
};
