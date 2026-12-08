import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { makeGzipAssetCache } from "../src/staticAssetGzip.ts";
import { buildEmbeddedAssetCache, serveStaticFile } from "../src/staticAssets.ts";

const LARGE_JS = `export const rows = [${Array.from({ length: 400 }, (_, i) => `"row-${i}"`).join(",")}];`;
const BINARY = new Uint8Array(4096).map((_, i) => (i * 7919) % 256);

const incompressible = (length: number, seed: number) => {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let i = 0; i < length; i++) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[i] = state >>> 24;
  }
  return bytes;
};

const embeddedFiles = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-embedded-"));
  const files = new Map<string, string>();
  const write = (route: string, stored: string, body: string | Uint8Array) => {
    const filePath = NodePath.join(dir, stored);
    NodeFS.writeFileSync(filePath, body);
    files.set(route, filePath);
  };

  write("/index.html", "index-a1.html", "<!doctype html><title>Scuttle</title>");
  write("/assets/app-Ab12Cd.js", "app-Ab12Cd-x9.js", "console.log(1)");
  write("/assets/app-Ab12Cd.css", "app-Ab12Cd-x9.css", "body{}");
  write("/assets/main-Ef34Gh.js", "main-Ef34Gh-x9.js", LARGE_JS);
  write("/assets/font-Ij56Kl.woff2", "font-Ij56Kl-x9.woff2", BINARY);
  write("/favicon.svg", "favicon-x9.svg", `<svg>${" ".repeat(2048)}</svg>`);

  return files;
};

const serve = async (pathname: string, acceptEncoding: string | null = null) => {
  const cache = buildEmbeddedAssetCache(embeddedFiles())!;
  return (await serveStaticFile(cache, pathname, acceptEncoding))!;
};

describe("embedded static assets", () => {
  it("returns null when nothing is embedded", () => {
    expect(buildEmbeddedAssetCache(new Map())).toBeNull();
  });

  it("serves index.html for / and unknown routes without caching", async () => {
    const cache = buildEmbeddedAssetCache(embeddedFiles())!;

    for (const pathname of ["/", "/index.html", "/threads/abc"]) {
      const response = (await serveStaticFile(cache, pathname, "gzip"))!;
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(response.headers.get("content-encoding")).toBeNull();
      expect(await response.text()).toContain("<title>Scuttle</title>");
    }
  });

  it("serves hashed assets as immutable with their content type", async () => {
    const js = await serve("/assets/app-Ab12Cd.js");
    const css = await serve("/assets/app-Ab12Cd.css");

    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(js.headers.get("content-type")).toStartWith("text/javascript");
    expect(await js.text()).toBe("console.log(1)");
    expect(css.headers.get("content-type")).toStartWith("text/css");
  });

  it("serves files outside /assets without the immutable header or gzip", async () => {
    const icon = await serve("/favicon.svg", "gzip");

    expect(icon.headers.get("content-type")).toStartWith("image/svg+xml");
    expect(icon.headers.get("cache-control")).toBeNull();
    expect(icon.headers.get("content-encoding")).toBeNull();
  });
});

describe("gzip negotiation for hashed assets", () => {
  it("gzips a hashed script when the client accepts gzip", async () => {
    const response = await serve("/assets/main-Ef34Gh.js", "gzip, deflate, br");
    const body = new Uint8Array(await response.arrayBuffer());

    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(response.headers.get("content-type")).toStartWith("text/javascript");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(Number(response.headers.get("content-length"))).toBe(body.byteLength);
    expect(body.byteLength).toBeLessThan(LARGE_JS.length);
    expect(new TextDecoder().decode(Bun.gunzipSync(body))).toBe(LARGE_JS);
  });

  it("serves the raw script with Vary when the client does not accept gzip", async () => {
    for (const acceptEncoding of [null, "br", "gzip;q=0"]) {
      const response = await serve("/assets/main-Ef34Gh.js", acceptEncoding);

      expect(response.headers.get("content-encoding")).toBeNull();
      expect(response.headers.get("vary")).toBe("Accept-Encoding");
      expect(await response.text()).toBe(LARGE_JS);
    }
  });

  it("skips gzip for hashed text assets under 1 KB", async () => {
    const response = await serve("/assets/app-Ab12Cd.js", "gzip");

    expect(response.headers.get("content-encoding")).toBeNull();
    expect(await response.text()).toBe("console.log(1)");
  });

  it("passes already-compressed binary assets through untouched", async () => {
    const response = await serve("/assets/font-Ij56Kl.woff2", "gzip");

    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("vary")).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BINARY);
  });

  it("compresses each hashed asset once and reuses the cached body", async () => {
    const cache = buildEmbeddedAssetCache(embeddedFiles())!;
    const first = await (await serveStaticFile(cache, "/assets/main-Ef34Gh.js", "gzip"))!.bytes();
    const cachedBytes = cache.gzipCache.cachedBytes();
    const second = await (await serveStaticFile(cache, "/assets/main-Ef34Gh.js", "gzip"))!.bytes();

    expect(cachedBytes).toBe(first.byteLength);
    expect(cache.gzipCache.cachedBytes()).toBe(cachedBytes);
    expect(second).toEqual(first);
  });
});

describe("makeGzipAssetCache", () => {
  it("evicts the oldest bodies once the cache passes its byte budget", async () => {
    const files = embeddedFiles();
    const script = files.get("/assets/main-Ef34Gh.js")!;
    const icon = files.get("/favicon.svg")!;
    const gzipCache = makeGzipAssetCache(1);

    const scriptBody = await gzipCache.gzip(script);
    await gzipCache.gzip(icon);

    expect(scriptBody.byteLength).toBeGreaterThan(0);
    expect(gzipCache.cachedBytes()).toBe(0);
  });

  it("keeps the byte count exact when a read finishes after another body forced eviction", async () => {
    const reads = new Map<string, (bytes: Uint8Array<ArrayBuffer>) => void>();
    const readCount = new Map<string, number>();
    const read = (filePath: string) => {
      readCount.set(filePath, (readCount.get(filePath) ?? 0) + 1);
      return new Promise<Uint8Array<ArrayBuffer>>((resolve) => reads.set(filePath, resolve));
    };
    const small = new TextEncoder().encode(LARGE_JS);
    const smallGzipBytes = Bun.gzipSync(small, { level: 4 }).byteLength;
    const gzipCache = makeGzipAssetCache(smallGzipBytes + 16, read);

    const slow = gzipCache.gzip("/slow.js");
    const fast = gzipCache.gzip("/fast.js");
    reads.get("/fast.js")?.(incompressible(8192, 1));
    await fast;
    reads.get("/slow.js")?.(incompressible(8192, 2));
    await slow;
    expect(gzipCache.cachedBytes()).toBe(0);

    const smallBody = gzipCache.gzip("/small.js");
    reads.get("/small.js")?.(small);
    await smallBody;
    await gzipCache.gzip("/small.js");

    expect(gzipCache.cachedBytes()).toBe(smallGzipBytes);
    expect(readCount.get("/small.js")).toBe(1);
  });

  it("forgets a failed read so the next request retries", async () => {
    const gzipCache = makeGzipAssetCache();
    const missing = NodePath.join(NodeOS.tmpdir(), "scuttle-missing-asset.js");

    await expect(gzipCache.gzip(missing)).rejects.toThrow();
    NodeFS.writeFileSync(missing, LARGE_JS);
    const body = await gzipCache.gzip(missing);
    NodeFS.rmSync(missing);

    expect(new TextDecoder().decode(Bun.gunzipSync(body))).toBe(LARGE_JS);
  });
});
