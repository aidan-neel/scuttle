import type { Database } from "bun:sqlite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GZIP_THRESHOLD_BYTES } from "./httpResponse.ts";
import * as Sqlite from "./persistence/Sqlite.ts";

const DEFAULT_MAX_ENTRIES = 24;
const DEFAULT_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

let memoryVersion = 0;

/** Bumps the in-memory generation whenever state a GET body can observe changes without a write. */
export const bumpResponseCacheMemoryVersion = (): void => {
  memoryVersion += 1;
};

export interface CacheVersion {
  readonly dbChanges: number;
  readonly dataVersion: number;
  readonly memoryVersion: number;
}
interface CacheEntry {
  readonly bytes: Uint8Array;
  gzipBytes: Uint8Array | null;
  readonly version: CacheVersion;
}

export interface ResponseCacheLookupOptions {
  readonly gzip?: boolean;
}

/**
 * The coherence stamp for anything derived from SQLite or in-memory live state. `total_changes`
 * covers writes on this connection and `data_version` covers another connection's commits, so an
 * entry is dropped on any write from any handle.
 */
export const readResponseCacheVersion = (db: Database): CacheVersion | null => {
  try {
    const changes = db.query<{ readonly tc: number }, []>("SELECT total_changes() AS tc").get();
    const dataVersion = db
      .query<{ readonly data_version: number }, []>("PRAGMA data_version")
      .get();
    return {
      dbChanges: changes?.tc ?? 0,
      dataVersion: dataVersion?.data_version ?? 0,
      memoryVersion,
    };
  } catch {
    return null;
  }
};

export const sameResponseCacheVersion = (left: CacheVersion, right: CacheVersion): boolean =>
  left.dbChanges === right.dbChanges &&
  left.dataVersion === right.dataVersion &&
  left.memoryVersion === right.memoryVersion;

export interface ResponseCacheLimits {
  readonly maxEntries?: number;
  readonly maxTotalBytes?: number;
}

export interface ResponseCacheShape {
  readonly lookup: (key: string, options?: ResponseCacheLookupOptions) => Response | null;
  readonly store: (key: string, response: Response) => Effect.Effect<Response>;
}

export class ResponseCache extends Context.Service<ResponseCache, ResponseCacheShape>()(
  "scuttle/server/ResponseCache",
) {}

const jsonResponse = (bytes: Uint8Array): Response =>
  new Response(bytes, {
    status: 200,
    headers: { "Content-Type": JSON_CONTENT_TYPE },
  });

const gzipJsonResponse = (bytes: Uint8Array): Response => {
  const headers = new Headers({
    "Content-Type": JSON_CONTENT_TYPE,
    "Content-Encoding": "gzip",
    Vary: "Accept-Encoding",
  });
  return new Response(bytes, { status: 200, headers });
};

const isUncacheablePath = (key: string): boolean =>
  key === "/api/environments" ||
  key.startsWith("/api/environments/") ||
  key.startsWith("/api/environments?") ||
  key === "/api/ssh-environments" ||
  key.startsWith("/api/ssh-environments/") ||
  key === "/api/hatch" ||
  key.startsWith("/api/hatch/");

export const makeResponseCache = (
  db: Database,
  limits: ResponseCacheLimits = {},
): ResponseCacheShape => {
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const entries = new Map<string, CacheEntry>();
  let totalBytes = 0;

  // total_changes covers writes on this connection; data_version changes when another connection
  // commits, which is how a direct SQLite edit from another handle invalidates the entry too.
  const readVersion = (): CacheVersion | null => readResponseCacheVersion(db);

  const entryBytes = (entry: CacheEntry): number =>
    entry.bytes.byteLength + (entry.gzipBytes?.byteLength ?? 0);

  const forget = (key: string): void => {
    const entry = entries.get(key);
    if (entry === undefined) return;
    totalBytes -= entryBytes(entry);
    entries.delete(key);
  };

  const evictOverflow = (keep: CacheEntry): void => {
    while (entries.size > maxEntries || totalBytes > maxTotalBytes) {
      const oldest = entries.keys().next();
      if (oldest.done) return;
      if (entries.get(oldest.value) === keep && entries.size === 1) return;
      forget(oldest.value);
    }
  };

  const remember = (key: string, bytes: Uint8Array, version: CacheVersion): void => {
    forget(key);
    const entry: CacheEntry = { bytes, gzipBytes: null, version };
    entries.set(key, entry);
    totalBytes += bytes.byteLength;
    evictOverflow(entry);
  };

  const gzipBytesFor = (entry: CacheEntry): Uint8Array => {
    if (entry.gzipBytes === null) {
      entry.gzipBytes = Bun.gzipSync(new Uint8Array(entry.bytes), { level: 1 });
      totalBytes += entry.gzipBytes.byteLength;
      evictOverflow(entry);
    }
    return entry.gzipBytes;
  };

  const lookup = (key: string, options: ResponseCacheLookupOptions = {}): Response | null => {
    if (isUncacheablePath(key)) return null;
    const entry = entries.get(key);
    if (entry === undefined) return null;
    const version = readVersion();
    if (version === null || !sameResponseCacheVersion(entry.version, version)) {
      forget(key);
      return null;
    }
    entries.delete(key);
    entries.set(key, entry);
    if (options.gzip === true && entry.bytes.byteLength > GZIP_THRESHOLD_BYTES) {
      return gzipJsonResponse(gzipBytesFor(entry));
    }
    return jsonResponse(entry.bytes);
  };

  const store = (key: string, response: Response): Effect.Effect<Response> =>
    Effect.promise(async () => {
      if (isUncacheablePath(key)) return response;
      if (response.status !== 200) return response;
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) return response;

      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength <= maxTotalBytes) {
        const version = readVersion();
        if (version !== null) remember(key, bytes, version);
      }
      return new Response(bytes, {
        status: 200,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      });
    });

  return { lookup, store };
};

export const cachedJsonResponse = (
  cache: ResponseCacheShape,
  key: string,
  produce: Effect.Effect<Response>,
  gzip = false,
): Effect.Effect<Response> => {
  const hit = cache.lookup(key, { gzip });
  if (hit !== null) return Effect.succeed(hit);
  return produce.pipe(Effect.flatMap((response) => cache.store(key, response)));
};

export const passthroughResponseCache: ResponseCacheShape = {
  lookup: () => null,
  store: (_key, response) => Effect.succeed(response),
};

export const layer = Layer.effect(
  ResponseCache,
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    return ResponseCache.of(makeResponseCache(db));
  }),
);
