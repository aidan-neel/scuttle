import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const INDEX_CACHE_MAX_BYTES = 256 * 1024;

interface StaticAssetEntry {
  readonly filePath: string;
  readonly cacheControl?: string | undefined;
}

export interface StaticAssetCache {
  readonly rootDir: string;
  readonly manifest: ReadonlyMap<string, StaticAssetEntry>;
  readonly indexBytes: Uint8Array<ArrayBuffer> | null;
  readonly indexFilePath: string | null;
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
        manifest.set(rel, { filePath: realPath, cacheControl: cacheControlFor(rel) });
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
  const manifest = new Map<string, StaticAssetEntry>();
  for (const [rel, filePath] of files) {
    manifest.set(rel, { filePath, cacheControl: cacheControlFor(rel) });
  }
  return withIndex(NodePath.sep, manifest);
};

const cacheControlFor = (rel: string): string | undefined =>
  rel.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : rel === "/index.html"
      ? "no-cache"
      : undefined;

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
  return { rootDir, manifest, indexBytes, indexFilePath };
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

export const serveStaticFile = (cache: StaticAssetCache, pathname: string): Response | null => {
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
  if (entry !== undefined) {
    if (entry.cacheControl !== undefined) {
      return new Response(Bun.file(entry.filePath), {
        headers: { "Cache-Control": entry.cacheControl },
      });
    }
    return new Response(Bun.file(entry.filePath));
  }
  return serveIndexFallback(cache);
};
