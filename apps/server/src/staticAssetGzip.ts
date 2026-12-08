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

export const makeGzipAssetCache = (maxBytes = GZIP_CACHE_MAX_BYTES): GzipAssetCache => {
  const entries = new Map<string, CachedGzip>();
  let totalBytes = 0;

  const evictOverBudget = () => {
    for (const [filePath, entry] of entries) {
      if (totalBytes <= maxBytes) return;
      entries.delete(filePath);
      totalBytes -= entry.byteLength;
    }
  };

  const compress = (filePath: string): CachedGzip => {
    const entry: CachedGzip = {
      byteLength: 0,
      body: Bun.file(filePath)
        .bytes()
        .then((raw) => {
          const body = Bun.gzipSync(raw, { level: GZIP_LEVEL });
          entry.byteLength = body.byteLength;
          totalBytes += body.byteLength;
          evictOverBudget();
          return body;
        })
        .catch((error: unknown) => {
          entries.delete(filePath);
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
