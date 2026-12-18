import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { acceptsGzip } from "./httpResponse.ts";
import {
  type GzipAssetCache,
  isGzipCandidate,
  isWorthGzipping,
  makeGzipAssetCache,
} from "./staticAssetGzip.ts";

const INDEX_CACHE_MAX_BYTES = 256 * 1024;

interface StaticAssetEntry {
  readonly filePath: string;
  readonly cacheControl?: string | undefined;
  readonly gzip: boolean;
}

export interface StaticAssetCache {
  readonly rootDir: string;
  readonly manifest: ReadonlyMap<string, StaticAssetEntry>;
  readonly indexBytes: Uint8Array<ArrayBuffer> | null;
  readonly indexFilePath: string | null;
  readonly gzipCache: GzipAssetCache;
}

const isWithinDir = (rootDir: string, targetPath: string): boolean =>
  targetPath === rootDir || targetPath.startsWith(`${rootDir}${NodePath.sep}`);

export const buildStaticAssetCache = (webDistDir: string): StaticAssetCache | null => {
  let rootDir: string;
  try {
    rootDir = NodeFS.realpathSync(NodePath.resolve(webDistDir));
    if (!NodeFS.statSync(rootDir).isDirectory()) return null;
  } catch {
    return null;
  }
  return lazyCache(rootDir, () => scanAssets(rootDir));
};

const lazyCache = (rootDir: string, load: () => StaticAssetCache): StaticAssetCache => {
  let cache: StaticAssetCache | undefined;
  const get = () => (cache ??= load());
  return {
    rootDir,
    get manifest() {
      return get().manifest;
    },
    get indexFilePath() {
      return get().indexFilePath;
    },
    get indexBytes() {
      return get().indexBytes;
    },
    get gzipCache() {
      return get().gzipCache;
    },
  };
};

const scanAssets = (rootDir: string): StaticAssetCache => {
  const manifest = new Map<string, StaticAssetEntry>();
  const activeDirs = new Set<string>([rootDir]);
  const walk = (dir: string, prefix: string): void => {
    let entries: ReadonlyArray<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = NodePath.join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      let realPath = fullPath;
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          realPath = NodeFS.realpathSync(fullPath);
          if (!isWithinDir(rootDir, realPath)) continue;
          const stat = NodeFS.statSync(realPath);
          isDir = stat.isDirectory();
          isFile = stat.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (activeDirs.has(realPath)) continue;
        activeDirs.add(realPath);
        try {
          walk(realPath, rel);
        } finally {
          activeDirs.delete(realPath);
        }
      } else if (isFile) {
        manifest.set(rel, assetEntry(rel, realPath));
      }
    }
  };
  walk(rootDir, "");

  return withIndex(rootDir, manifest);
};

export const buildEmbeddedAssetCache = (
  files: ReadonlyMap<string, string>,
): StaticAssetCache | null => {
  if (files.size === 0) return null;
  return lazyCache(NodePath.sep, () => {
    const manifest = new Map<string, StaticAssetEntry>();
    for (const [rel, filePath] of files) {
      manifest.set(rel, assetEntry(rel, filePath));
    }
    return withIndex(NodePath.sep, manifest);
  });
};

const cacheControlFor = (rel: string): string | undefined =>
  rel.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : rel === "/index.html"
      ? "no-cache"
      : undefined;

const assetEntry = (rel: string, filePath: string): StaticAssetEntry => ({
  filePath,
  cacheControl: cacheControlFor(rel),
  gzip: isGzipCandidate(rel),
});

const withIndex = (
  rootDir: string,
  manifest: ReadonlyMap<string, StaticAssetEntry>,
): StaticAssetCache => {
  const indexFilePath = manifest.get("/index.html")?.filePath ?? null;
  let indexBytes: Uint8Array<ArrayBuffer> | null = null;
  if (indexFilePath !== null) {
    try {
      const size = NodeFS.statSync(indexFilePath).size;
      if (size <= INDEX_CACHE_MAX_BYTES) {
        const buf = NodeFS.readFileSync(indexFilePath);
        const copy = new Uint8Array(buf.byteLength);
        copy.set(buf);
        indexBytes = copy;
      }
    } catch {
      // Fall back to Bun.file streaming if index.html read fails.
    }
  }
  return { rootDir, manifest, indexBytes, indexFilePath, gzipCache: makeGzipAssetCache() };
};

const INDEX_HTML_HEADERS = {
  "Cache-Control": "no-cache",
  "Content-Type": "text/html; charset=utf-8",
};

const serveIndexFallback = (cache: StaticAssetCache): Response | null => {
  if (cache.indexBytes !== null) {
    return new Response(cache.indexBytes, { headers: INDEX_HTML_HEADERS });
  }
  return cache.indexFilePath !== null
    ? new Response(Bun.file(cache.indexFilePath), { headers: INDEX_HTML_HEADERS })
    : null;
};

const serveEntry = async (
  cache: StaticAssetCache,
  entry: StaticAssetEntry,
  acceptEncoding: string | null,
): Promise<Response> => {
  const file = Bun.file(entry.filePath);
  const headers = new Headers();
  if (entry.cacheControl !== undefined) headers.set("Cache-Control", entry.cacheControl);
  if (!entry.gzip) return new Response(file, { headers });

  headers.set("Vary", "Accept-Encoding");
  if (!acceptsGzip(acceptEncoding) || !isWorthGzipping(file.size)) {
    return new Response(file, { headers });
  }

  const body = await cache.gzipCache.gzip(entry.filePath);
  headers.set("Content-Type", file.type);
  headers.set("Content-Encoding", "gzip");
  headers.set("Content-Length", String(body.byteLength));
  return new Response(body, { headers });
};

export const serveStaticFile = async (
  cache: StaticAssetCache,
  pathname: string,
  acceptEncoding: string | null,
): Promise<Response | null> => {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  if (safePath.includes("..") || safePath.includes("\\")) {
    const resolved = NodePath.resolve(cache.rootDir, `.${safePath}`);
    if (resolved !== cache.rootDir && !resolved.startsWith(`${cache.rootDir}${NodePath.sep}`)) {
      return new Response("Forbidden", { status: 403 });
    }
  }
  if (safePath === "/index.html") {
    const cachedIndex = serveIndexFallback(cache);
    if (cachedIndex !== null) return cachedIndex;
  }
  const entry = cache.manifest.get(safePath);
  if (entry !== undefined) return serveEntry(cache, entry, acceptEncoding);

  return serveIndexFallback(cache);
};
