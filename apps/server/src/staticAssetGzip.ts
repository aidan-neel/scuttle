import * as NodePath from "node:path";

const GZIP_MIN_BYTES = 1024;
const GZIP_LEVEL = 4;
const GZIP_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const COMPRESSIBLE_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".map",
  ".mjs",
  ".svg",
  ".txt",
]);

export const isGzipCandidate = (rel: string): boolean =>
  rel.startsWith("/assets/") && COMPRESSIBLE_EXTENSIONS.has(NodePath.extname(rel).toLowerCase());

export const isWorthGzipping = (byteLength: number): boolean => byteLength >= GZIP_MIN_BYTES;

export interface GzipAssetCache {
  readonly gzip: (filePath: string) => Promise<Uint8Array<ArrayBuffer>>;
  readonly cachedBytes: () => number;
}

interface CachedGzip {
  readonly body: Promise<Uint8Array<ArrayBuffer>>;
  byteLength: number;
}

type ReadBytes = (filePath: string) => Promise<Uint8Array<ArrayBuffer>>;

const readFileBytes: ReadBytes = (filePath) => Bun.file(filePath).bytes();

/**
 * Gzips each asset once and keeps the bodies under `maxBytes`, oldest first out. An entry whose
 * read is still in flight weighs nothing yet, so eviction skips it; it is counted and may be
 * evicted itself once its body exists.
 */
export const makeGzipAssetCache = (
  maxBytes = GZIP_CACHE_MAX_BYTES,
  read: ReadBytes = readFileBytes,
): GzipAssetCache => {
  const entries = new Map<string, CachedGzip>();
  let totalBytes = 0;

  const evictOverBudget = () => {
    for (const [filePath, entry] of entries) {
      if (totalBytes <= maxBytes) return;
      if (entry.byteLength === 0) continue;
      entries.delete(filePath);
      totalBytes -= entry.byteLength;
    }
  };

  const compress = (filePath: string): CachedGzip => {
    const entry: CachedGzip = {
      byteLength: 0,
      body: read(filePath)
        .then((raw) => {
          const body = Bun.gzipSync(raw, { level: GZIP_LEVEL });
          if (entries.get(filePath) !== entry) return body;
          entry.byteLength = body.byteLength;
          totalBytes += body.byteLength;
          evictOverBudget();
          return body;
        })
        .catch((error: unknown) => {
          if (entries.get(filePath) === entry) entries.delete(filePath);
          throw error;
        }),
    };
    entries.set(filePath, entry);
    return entry;
  };

  return {
    gzip: (filePath) => (entries.get(filePath) ?? compress(filePath)).body,
    cachedBytes: () => totalBytes,
  };
};
