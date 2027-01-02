import type { Database } from "bun:sqlite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GZIP_THRESHOLD_BYTES } from "./httpResponse.ts";
import * as Sqlite from "./persistence/Sqlite.ts";

const DEFAULT_MAX_ENTRIES = 24;
const MAX_LIVE_THREAD_VERSIONS = 1_024;
const DEFAULT_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

let memoryVersion = 0;
let liveVersion = 0;
let liveSnapshotVersion = 0;
const liveThreadVersions = new Map<string, number>();

/** Bumps the in-memory generation whenever state a GET body can observe changes without a write. */
export const bumpResponseCacheMemoryVersion = (): void => {
  memoryVersion += 1;
  liveThreadVersions.clear();
};

/** Streaming state a body holds: none, every thread's `ThreadLive`, one thread's turn, or any of it. */
export type LiveScope =
  | { readonly kind: "none" }
  | { readonly kind: "snapshot" }
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "any" };

const ANY_LIVE: LiveScope = { kind: "any" };

/** Invalidates only the bodies that hold this thread's streamed text or activities. */
export const bumpLiveThreadVersion = (threadId: string): void => {
  liveVersion += 1;
  // Advance the generation before forgetting ids so an older stamp cannot match again.
  if (liveThreadVersions.size >= MAX_LIVE_THREAD_VERSIONS && !liveThreadVersions.has(threadId)) {
    bumpResponseCacheMemoryVersion();
  }
  liveThreadVersions.set(threadId, liveVersion);
};

/** Invalidates only the bodies that hold the live snapshot of every thread. */
export const bumpLiveSnapshotVersion = (): void => {
  liveVersion += 1;
  liveSnapshotVersion = liveVersion;
};

const readLiveVersion = (scope: LiveScope): number => {
  switch (scope.kind) {
    case "none":
      return 0;
    case "snapshot":
      return liveSnapshotVersion;
    case "thread":
      return liveThreadVersions.get(scope.threadId) ?? 0;
    case "any":
      return liveVersion;
  }
};

export interface CacheVersion {
  readonly dbChanges: number;
  readonly dataVersion: number;
  readonly memoryVersion: number;
  readonly liveVersion: number;
}
/** The state a body was built from, taken before building it so a change meanwhile drops the body. */
interface CacheStamp {
  readonly version: CacheVersion;
  readonly live: LiveScope;
}
interface CacheEntry extends CacheStamp {
  readonly bytes: Uint8Array;
  gzipBytes: Uint8Array | null;
}

export interface ResponseCacheLookupOptions {
  readonly gzip?: boolean;
}

interface CachedJsonOptions extends ResponseCacheLookupOptions {
  /** Defaults to any live state, so a body that leaves this out is never served stale. */
  readonly live?: LiveScope;
}

/**
 * The coherence stamp for anything derived from SQLite or in-memory live state. `total_changes`
 * covers writes on this connection and `data_version` covers another connection's commits, so an
 * entry is dropped on any write from any handle.
 */
export const readResponseCacheVersion = (
  db: Database,
  live: LiveScope = ANY_LIVE,
): CacheVersion | null => {
  try {
    const changes = db.query<{ readonly tc: number }, []>("SELECT total_changes() AS tc").get();
    const dataVersion = db
      .query<{ readonly data_version: number }, []>("PRAGMA data_version")
      .get();
    return {
      dbChanges: changes?.tc ?? 0,
      dataVersion: dataVersion?.data_version ?? 0,
      memoryVersion,
      liveVersion: readLiveVersion(live),
    };
  } catch {
    return null;
  }
};

export const sameResponseCacheVersion = (left: CacheVersion, right: CacheVersion): boolean =>
  left.dbChanges === right.dbChanges &&
  left.dataVersion === right.dataVersion &&
  left.memoryVersion === right.memoryVersion &&
  left.liveVersion === right.liveVersion;

export interface ResponseCacheLimits {
  readonly maxEntries?: number;
  readonly maxTotalBytes?: number;
}

export interface ResponseCacheShape {
  readonly lookup: (key: string, options?: ResponseCacheLookupOptions) => Response | null;
  readonly stamp: (live: LiveScope) => CacheStamp | null;
  readonly store: (
    key: string,
    response: Response,
    stamp: CacheStamp | null,
  ) => Effect.Effect<Response>;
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

  const stamp = (live: LiveScope): CacheStamp | null => {
    const version = readResponseCacheVersion(db, live);
    return version === null ? null : { version, live };
  };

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

  const remember = (key: string, bytes: Uint8Array, from: CacheStamp): void => {
    forget(key);
    const entry: CacheEntry = { ...from, bytes, gzipBytes: null };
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
    const version = readResponseCacheVersion(db, entry.live);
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

  const store: ResponseCacheShape["store"] = (key, response, from) =>
    Effect.promise(async () => {
      if (isUncacheablePath(key)) return response;
      if (response.status !== 200) return response;
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) return response;

      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength <= maxTotalBytes && from !== null) remember(key, bytes, from);
      return new Response(bytes, {
        status: 200,
        statusText: response.statusText,
        headers: new Headers(response.headers),
      });
    });

  return { lookup, stamp, store };
};

export const cachedJsonResponse = (
  cache: ResponseCacheShape,
  key: string,
  produce: Effect.Effect<Response>,
  options: CachedJsonOptions = {},
): Effect.Effect<Response> => {
  const hit = cache.lookup(key, { gzip: options.gzip ?? false });
  if (hit !== null) return Effect.succeed(hit);
  const stamp = cache.stamp(options.live ?? ANY_LIVE);
  return produce.pipe(Effect.flatMap((response) => cache.store(key, response, stamp)));
};

export const passthroughResponseCache: ResponseCacheShape = {
  lookup: () => null,
  stamp: () => null,
  store: (_key, response) => Effect.succeed(response),
};

export const layer = Layer.effect(
  ResponseCache,
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    return ResponseCache.of(makeResponseCache(db));
  }),
);
