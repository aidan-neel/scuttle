import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  checkBundleLayout,
  findHashedAssetRefs,
  findIndexAssetRefs,
  resolveBundleLayout,
} from "../../../scripts/e2e/desktopBundle.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const BUNDLE_FILES: Readonly<Record<string, string>> = {
  "bin/launcher.exe": "MZ",
  "bin/bun.exe": "MZ",
  "Resources/build.json": '{"mainProcess":"bun","electrobunVersion":"2.0.7"}',
  "Resources/version.json": '{"version":"0.1.0","identifier":"dev.scuttle.app","channel":"dev"}',
  "Resources/app/bun/index.js": 'import * as fs from "node:fs"; fs.existsSync("/");',
  "Resources/app/wsl-server/server.mjs": 'import { Database } from "bun:sqlite"; new Database();',
  "Resources/app/wsl-server/stdioBridge.mjs": "process.stdin.resume();",
  "Resources/app/views/mainview/index.html":
    '<link rel="stylesheet" href="/assets/index-BPXuV2KC.css"><script type="module" src="/assets/index-C1xhQ3DY.js"></script>',
  "Resources/app/views/mainview/assets/index-C1xhQ3DY.js": 'import("./Page-A1b2C3d4.js")',
  "Resources/app/views/mainview/assets/Page-A1b2C3d4.js": "export {}",
  "Resources/app/views/mainview/assets/index-BPXuV2KC.css":
    "@font-face{src:url(/assets/latin-700-DgxvlVwS.woff2)}",
  "Resources/app/views/mainview/assets/latin-700-DgxvlVwS.woff2": "wOF2",
  "Resources/app/astack/skills/go/SKILL.md": "# go",
};

const makeBundle = (overrides: Readonly<Record<string, string | null>> = {}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bundle-test-"));
  tempDirs.push(root);
  for (const [rel, content] of Object.entries({ ...BUNDLE_FILES, ...overrides })) {
    if (content === null) continue;
    const path = NodePath.join(root, rel);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, content);
  }
  return root;
};

const failuresOf = (root: string) =>
  checkBundleLayout(resolveBundleLayout(root)).filter((check) => !check.ok);

describe("compiled desktop bundle layout", () => {
  it("passes a complete Windows bundle", () => {
    expect(failuresOf(makeBundle())).toEqual([]);
  });

  it("resolves the Linux and macOS launchers and resource roots", () => {
    const linux = resolveBundleLayout(makeBundle({ "bin/launcher.exe": null }));
    expect(linux.launcher).toEndWith("/bin/launcher");
    const mac = resolveBundleLayout(
      makeBundle({ "bin/launcher.exe": null, "Contents/MacOS/launcher": "x" }),
    );
    expect(mac.webDistDir).toEndWith("/Contents/Resources/app/views/mainview");
  });

  it.each([
    "bin/launcher.exe",
    "bin/bun.exe",
    "Resources/build.json",
    "Resources/version.json",
    "Resources/app/bun/index.js",
    "Resources/app/wsl-server/server.mjs",
    "Resources/app/wsl-server/stdioBridge.mjs",
    "Resources/app/views/mainview/index.html",
    "Resources/app/views/mainview/assets/index-C1xhQ3DY.js",
    "Resources/app/views/mainview/assets/index-BPXuV2KC.css",
    "Resources/app/astack/skills/go/SKILL.md",
  ])("fails when %s is missing", (rel) => {
    expect(failuresOf(makeBundle({ [rel]: null }))).not.toEqual([]);
  });

  it("names a lazy chunk or font that index.html does not reference directly", () => {
    const root = makeBundle({
      "Resources/app/views/mainview/assets/Page-A1b2C3d4.js": null,
      "Resources/app/views/mainview/assets/latin-700-DgxvlVwS.woff2": null,
    });
    const [failure] = failuresOf(root);
    expect(failure?.detail).toContain("Page-A1b2C3d4.js");
    expect(failure?.detail).toContain("latin-700-DgxvlVwS.woff2");
  });

  it("fails when a bundled script still imports an unbundled package", () => {
    const failures = failuresOf(
      makeBundle({
        "Resources/app/bun/index.js":
          'import { startScuttleServer } from "@scuttle/server/server"; startScuttleServer();',
      }),
    );
    expect(failures.map((failure) => failure.detail)).toEqual([
      "unbundled imports: @scuttle/server/server",
    ]);
  });

  it("finds relative and absolute asset refs and ignores remote URLs and grammar scopes", () => {
    expect(
      findIndexAssetRefs(
        '<link href="/favicon.ico"><link href="https://example.com/a.css"><script src="/assets/a.js">',
      ),
    ).toEqual(["/favicon.ico", "/assets/a.js"]);
    expect(
      findHashedAssetRefs(
        '["assets/a-A1b2C3d4.js"];import"./b-A1b2C3d4.js";"meta.tagged-template.js"',
      ),
    ).toEqual(["a-A1b2C3d4.js", "b-A1b2C3d4.js"]);
  });
});
