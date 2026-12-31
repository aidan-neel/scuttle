const CONNECTION =
  /^((?:jdbc:)?[a-z][a-z0-9+]*:\/\/)((?:[^/?#]*@)?)([^/?#]*)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;
const DATABASE_SCHEME =
  /^(?:jdbc:)?(?:postgres|postgresql|mysql|mysql2|mariadb|mongodb)(?:\+\w+)?:/i;
const POSTGRES_SCHEME = /^(?:jdbc:)?postgres(?:ql)?(?:\+\w+)?:/i;
const REDIS_SCHEME = /^(?:redis|valkey)s?:/i;
const SQLITE_FILE = /^((?:file:|sqlite:|sqlite3:)(?:\/\/)?)(\/[^?]+)(\?.*)?$/i;
const LOOPBACK = new Set(["", "localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"]);
const POSTGRES_NAME_LIMIT = 63;

export type DatabaseRewrite =
  | { readonly kind: "none" }
  | { readonly kind: "shared"; readonly database: string | null }
  | { readonly kind: "database"; readonly value: string; readonly original: string | null }
  | { readonly kind: "schema"; readonly value: string; readonly database: string | null };

export const isLoopbackHost = (host: string): boolean =>
  LOOPBACK.has(
    host
      .trim()
      .toLowerCase()
      .replace(/^(\[[^\]]*\]|[^:[\]]*):\d+$/, "$1"),
  );

const isLocal = (hosts: string): boolean => hosts.split(",").every(isLoopbackHost);

export const withSlotSuffix = (name: string, slot: number): string => {
  const suffix = `_slot_${slot}`;
  return `${name.slice(0, POSTGRES_NAME_LIMIT - suffix.length)}${suffix}`;
};

const suffixFile = (path: string, slot: number): string => {
  const extension = /\.[^./]+$/.exec(path)?.[0] ?? "";
  return `${path.slice(0, path.length - extension.length)}_slot_${slot}${extension}`;
};

const SCHEMA_PARAM = /([?&]schema=)([^&]+)/;

export const rewriteDatabaseUrl = (value: string, slot: number): DatabaseRewrite => {
  const sqlite = SQLITE_FILE.exec(value);
  if (sqlite !== null) {
    const [, scheme = "", path = "", query = ""] = sqlite;
    return {
      kind: "database",
      value: `${scheme}${suffixFile(path, slot)}${query}`,
      original: null,
    };
  }
  if (!DATABASE_SCHEME.test(value)) return { kind: "none" };
  const match = CONNECTION.exec(value);
  if (match === null || value.includes("$")) return { kind: "shared", database: null };
  const [, scheme = "", user = "", hosts = "", path = "", query = "", hash = ""] = match;
  const database = path.slice(1);
  if (scheme.toLowerCase().includes("+srv") || !isLocal(hosts) || database === "") {
    return { kind: "shared", database: database || null };
  }
  const schema = POSTGRES_SCHEME.test(value) ? SCHEMA_PARAM.exec(query) : null;
  if (schema !== null) {
    const name = schema[2] ?? "public";
    const isolated = name === "public" ? `slot_${slot}` : withSlotSuffix(name, slot);
    const nextQuery = query.replace(SCHEMA_PARAM, (_whole, prefix: string) => prefix + isolated);
    return {
      kind: "schema",
      value: `${scheme}${user}${hosts}${path}${nextQuery}${hash}`,
      database,
    };
  }
  return {
    kind: "database",
    value: `${scheme}${user}${hosts}/${withSlotSuffix(database, slot)}${query}${hash}`,
    original: database,
  };
};

export type RedisUrl =
  | { readonly kind: "none" }
  | { readonly kind: "shared" }
  | {
      readonly kind: "local";
      readonly index: number;
      readonly withIndex: (index: number) => string;
    };

export const parseRedisUrl = (value: string): RedisUrl => {
  if (!REDIS_SCHEME.test(value)) return { kind: "none" };
  const match = CONNECTION.exec(value);
  if (match === null || value.includes("$")) return { kind: "shared" };
  const [, scheme = "", user = "", hosts = "", path = "", query = "", hash = ""] = match;
  if (!isLocal(hosts)) return { kind: "shared" };
  const inQuery = /([?&]db=)(\d+)/.exec(query);
  const index = Number(inQuery?.[2] ?? (/^\/(\d+)$/.exec(path)?.[1] || 0));
  return {
    kind: "local",
    index,
    withIndex: (next) =>
      inQuery === null
        ? `${scheme}${user}${hosts}/${next}${query}${hash}`
        : `${scheme}${user}${hosts}${path}${query.replace(/([?&]db=)\d+/, `$1${next}`)}${hash}`,
  };
};

const LAST_REDIS_INDEX = 15;

/**
 * Maps the Redis databases a project uses to ones for this slot, never one the main checkout uses.
 * Redis has 16 by default, so slots share once those run out.
 */
export const mapRedisIndexes = (
  used: ReadonlyArray<number>,
  slot: number,
): { readonly get: (index: number) => number; readonly isShared: boolean } => {
  const originals = [...new Set(used)].sort((a, b) => a - b);
  const free = Array.from({ length: LAST_REDIS_INDEX }, (_, n) => n + 1).filter(
    (index) => !originals.includes(index),
  );
  if (free.length < originals.length) return { get: (index) => index, isShared: true };
  const first = (slot - 1) * originals.length;
  const mapped = new Map(
    originals.map((index, offset) => [index, free[(first + offset) % free.length] ?? index]),
  );
  return {
    get: (index) => mapped.get(index) ?? index,
    isShared: first + originals.length > free.length,
  };
};
