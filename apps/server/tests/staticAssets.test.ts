import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { buildEmbeddedAssetCache, serveStaticFile } from "../src/staticAssets.ts";

const embeddedFiles = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-embedded-"));
  const files = new Map<string, string>();
  const write = (route: string, stored: string, body: string) => {
    const filePath = NodePath.join(dir, stored);
    NodeFS.writeFileSync(filePath, body);
    files.set(route, filePath);
  };

  write("/index.html", "index-a1.html", "<!doctype html><title>Scuttle</title>");
  write("/assets/app-Ab12Cd.js", "app-Ab12Cd-x9.js", "console.log(1)");
  write("/assets/app-Ab12Cd.css", "app-Ab12Cd-x9.css", "body{}");
  write("/favicon.svg", "favicon-x9.svg", "<svg/>");

  return files;
};

describe("embedded static assets", () => {
  it("returns null when nothing is embedded", () => {
    expect(buildEmbeddedAssetCache(new Map())).toBeNull();
  });

  it("serves index.html for / and unknown routes without caching", async () => {
    const cache = buildEmbeddedAssetCache(embeddedFiles())!;

    for (const pathname of ["/", "/index.html", "/threads/abc"]) {
      const response = serveStaticFile(cache, pathname)!;
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(await response.text()).toContain("<title>Scuttle</title>");
    }
  });

  it("serves hashed assets as immutable with their content type", async () => {
    const cache = buildEmbeddedAssetCache(embeddedFiles())!;
    const js = serveStaticFile(cache, "/assets/app-Ab12Cd.js")!;
    const css = serveStaticFile(cache, "/assets/app-Ab12Cd.css")!;

    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(js.headers.get("content-type")).toStartWith("text/javascript");
    expect(await js.text()).toBe("console.log(1)");
    expect(css.headers.get("content-type")).toStartWith("text/css");
  });

  it("serves files outside /assets without the immutable header", () => {
    const cache = buildEmbeddedAssetCache(embeddedFiles())!;
    const icon = serveStaticFile(cache, "/favicon.svg")!;

    expect(icon.headers.get("content-type")).toStartWith("image/svg+xml");
    expect(icon.headers.get("cache-control")).toBeNull();
  });
});
