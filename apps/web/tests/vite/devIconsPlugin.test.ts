import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { build, createServer, type ViteDevServer } from "vite";
import { DEV_ICON_TYPES, devIconsPlugin } from "../../vite/devIconsPlugin.ts";

let root = "";
let server: ViteDevServer | null = null;

beforeAll(async () => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dev-icons-"));
  for (const dir of ["public", "dev-icons"]) {
    NodeFS.mkdirSync(NodePath.join(root, dir));
    for (const path of DEV_ICON_TYPES.keys()) {
      NodeFS.writeFileSync(NodePath.join(root, dir, path), `${dir}${path}`);
    }
  }
  NodeFS.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><html></html>");

  server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [devIconsPlugin(NodePath.join(root, "dev-icons"))],
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
});

afterAll(async () => {
  await server?.close();
  NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("devIconsPlugin", () => {
  test("serves the dev server icons instead of the public ones under vite dev", async () => {
    const base = server?.resolvedUrls?.local[0] ?? "";

    for (const [path, type] of DEV_ICON_TYPES) {
      const response = await fetch(new URL(path.slice(1), base));
      expect(response.headers.get("content-type")).toBe(type);
      expect(await response.text()).toBe(`dev-icons${path}`);
    }
  });

  test("keeps the public icons in a production build", async () => {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [devIconsPlugin(NodePath.join(root, "dev-icons"))],
      build: { outDir: "dist", emptyOutDir: true },
    });

    for (const path of DEV_ICON_TYPES.keys()) {
      expect(NodeFS.readFileSync(NodePath.join(root, "dist", path), "utf8")).toBe(`public${path}`);
    }
  }, 30_000);

  test("has every icon it serves checked in", () => {
    for (const path of DEV_ICON_TYPES.keys()) {
      expect(NodeFS.existsSync(new URL(`../../dev-icons${path}`, import.meta.url))).toBe(true);
    }
  });
});
