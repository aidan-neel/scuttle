import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { isWebReloadNeeded, webBuildIdFromIndexHtml } from "@scuttle/shared/webBuildId";
import { build } from "vite";
import { webBuildIdPlugin } from "../../vite/webBuildIdPlugin.ts";

GlobalRegistrator.register();
const { readWebBuildId } = await import("../../src/lib/webBuild.ts");

let root = "";

beforeAll(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-web-build-id-"));
  NodeFS.writeFileSync(
    NodePath.join(root, "index.html"),
    '<!doctype html><html><head><title>t</title></head><body><script type="module" src="/main.ts"></script></body></html>',
  );
});

afterAll(async () => {
  NodeFS.rmSync(root, { recursive: true, force: true });
  await GlobalRegistrator.unregister();
});

const buildFixture = async (source: string) => {
  NodeFS.writeFileSync(NodePath.join(root, "main.ts"), source);
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [webBuildIdPlugin()],
    build: { outDir: "dist", emptyOutDir: true },
  });

  return NodeFS.readFileSync(NodePath.join(root, "dist", "index.html"), "utf8");
};

const clientBuildIdFor = (html: string) =>
  readWebBuildId(new DOMParser().parseFromString(html, "text/html"));

describe("webBuildIdPlugin", () => {
  test("gives the client and the server the same build id for one built index.html", async () => {
    const html = await buildFixture('document.title = "one";');
    const clientBuildId = clientBuildIdFor(html);

    expect(clientBuildId).toMatch(/^[0-9a-f]{12}$/u);
    expect(webBuildIdFromIndexHtml(html)).toBe(clientBuildId);
    expect(isWebReloadNeeded(clientBuildId, webBuildIdFromIndexHtml(html))).toBe(false);
  }, 30_000);

  test("keeps the build id stable when the sources do not change", async () => {
    const first = await buildFixture('document.title = "same";');
    const second = await buildFixture('document.title = "same";');

    expect(clientBuildIdFor(second)).toBe(clientBuildIdFor(first));
  }, 30_000);

  test("asks the loaded client to reload once a new build replaces index.html", async () => {
    const loaded = clientBuildIdFor(await buildFixture('document.title = "old";'));
    const rebuilt = webBuildIdFromIndexHtml(await buildFixture('document.title = "new";'));

    expect(rebuilt).not.toBe(loaded);
    expect(isWebReloadNeeded(loaded, rebuilt)).toBe(true);
  }, 30_000);

  test("asks for a reload when index.html is replaced by one without a build id", async () => {
    const loaded = clientBuildIdFor(await buildFixture('document.title = "meta";'));
    const replaced = webBuildIdFromIndexHtml("<!doctype html><html><head></head></html>");

    expect(isWebReloadNeeded(loaded, replaced)).toBe(true);
  }, 30_000);

  test("reads dev from a page served without a build id", () => {
    expect(clientBuildIdFor("<!doctype html><html><head></head></html>")).toBe("dev");
  });
});
