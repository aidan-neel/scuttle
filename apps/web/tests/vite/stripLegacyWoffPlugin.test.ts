import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { build } from "vite";
import { stripLegacyWoffPlugin } from "../../vite/stripLegacyWoffPlugin.ts";

const FONTS = ["paired.woff2", "paired.woff", "solo.woff", "direct.woff2", "direct.woff"];
const CSS = `
@font-face {
  font-family: Paired;
  src: url(./paired.woff2) format("woff2"), url(./paired.woff) format("woff");
}
@font-face {
  font-family: Solo;
  src: url(./solo.woff) format("woff");
}
@font-face {
  font-family: Direct;
  src: url(./direct.woff2) format("woff2");
}
@font-face {
  font-family: DirectLegacy;
  src: url(./direct.woff) format("woff");
}
`;

let root = "";

beforeAll(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-strip-woff-"));
  for (const font of FONTS) NodeFS.writeFileSync(NodePath.join(root, font), `font:${font}`);
  NodeFS.writeFileSync(NodePath.join(root, "fonts.css"), CSS);
  NodeFS.writeFileSync(NodePath.join(root, "main.ts"), 'import "./fonts.css";');
  NodeFS.writeFileSync(
    NodePath.join(root, "index.html"),
    '<!doctype html><html><head></head><body><script type="module" src="/main.ts"></script></body></html>',
  );
});

afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const buildFixture = async (minify: boolean) => {
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [stripLegacyWoffPlugin()],
    build: { outDir: "dist", emptyOutDir: true, assetsInlineLimit: 0, cssMinify: minify },
  });
  const assets = NodeFS.readdirSync(NodePath.join(root, "dist", "assets"));
  const sheet = assets.find((name) => name.endsWith(".css")) ?? "";
  const css = NodeFS.readFileSync(NodePath.join(root, "dist", "assets", sheet), "utf8");
  const fonts = assets
    .filter((name) => /\.woff2?$/.test(name))
    .map((name) => name.replace(/-[\w-]{8}(?=\.woff)/, ""))
    .sort();
  const references = [...css.matchAll(/url\(\s*["']?\/assets\/([^"')]+)/g)].map(
    (match) => match[1] ?? "",
  );

  return { assets, css, fonts, references };
};

describe.each([true, false])("stripLegacyWoffPlugin with cssMinify %p", (minify) => {
  test("drops a .woff that has a .woff2 twin, along with its CSS fallback", async () => {
    const { css, fonts } = await buildFixture(minify);

    expect(fonts).not.toContain("paired.woff");
    expect(fonts).toContain("paired.woff2");
    expect(css).not.toMatch(/paired-[\w-]{8}\.woff(?!2)/);
    expect(css).toMatch(/paired-[\w-]{8}\.woff2/);
  }, 30_000);

  test("keeps a .woff that has no .woff2 twin or is still referenced on its own", async () => {
    const { fonts } = await buildFixture(minify);

    expect(fonts).toContain("solo.woff");
    expect(fonts).toContain("direct.woff");
  }, 30_000);

  test("leaves no CSS reference to a file that was not emitted", async () => {
    const { assets, references } = await buildFixture(minify);

    expect(references.length).toBeGreaterThan(0);
    expect(references.filter((name) => !assets.includes(name))).toEqual([]);
  }, 30_000);
});
