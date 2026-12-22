import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DESKTOP_CHANNEL_META } from "../../../scripts/desktop-compile-args.ts";
import { bundleServerEntrypoint } from "../../../scripts/desktop-payload.ts";
import {
  checkBundleLayout,
  pickAppExecutable,
  readPlistExecutable,
  resolveBundleLayout,
} from "../../../scripts/e2e/desktopBundle.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, rel: string, body = "x") => {
  const path = NodePath.join(root, rel);
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, body);
};

const writeResources = (root: string, resourcesRel: string) => {
  const at = (rel: string) => NodePath.join(resourcesRel, rel);
  write(root, at("server/server.mjs"), 'import "node:fs";\nconsole.log("server");\n');
  write(root, at("server/stdioBridge.mjs"), 'console.log("bridge");\n');
  write(
    root,
    at("web/index.html"),
    '<script type="module" src="/assets/index-abcdefgh.js"></script>',
  );
  write(root, at("web/assets/index-abcdefgh.js"), 'import("./chunk-12345678.js");');
  write(root, at("web/assets/chunk-12345678.js"), "export {};");
  write(root, at("astack/skills/go/SKILL.md"), "# go");
};

const fixture = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-layout-"));
  dirs.push(dir);
  return dir;
};

describe("resolveBundleLayout", () => {
  test("stages the speech worker's runtime dependencies beside the server", async () => {
    const server = NodePath.join(fixture(), "server");
    await bundleServerEntrypoint(server, DESKTOP_CHANNEL_META.dev, async () => {});
    const modules = NodePath.join(server, "node_modules");
    const exists = (file: string) => NodeFS.existsSync(NodePath.join(modules, file));
    expect(exists("transcribe-cpp/dist/index.js")).toBe(true);
    expect(exists("koffi/index.js")).toBe(true);
    const koffi = `@koromix/koffi-${process.platform}-${process.arch}`;
    expect(exists(koffi)).toBe(true);
    if (process.platform === "linux") {
      expect(exists(`${koffi}/linux_${process.arch}/koffi.node`)).toBe(true);
      expect(exists(`${koffi}/musl_${process.arch}`)).toBe(false);
    }
    const providers = NodeFS.readdirSync(NodePath.join(modules, "@transcribe-cpp"));
    expect(providers).toHaveLength(1);
    expect(exists(`@transcribe-cpp/${providers[0]}/contract.json`)).toBe(true);
    const probe = Bun.spawnSync([process.execPath, "-e", 'await import("transcribe-cpp")'], {
      cwd: server,
      env: { ...process.env, TRANSCRIBE_BACKENDS: "cpu" },
    });
    expect(probe.stderr.toString()).toBe("");
    expect(probe.exitCode).toBe(0);
  });

  test("reads a Windows install folder with the sidecar beside the exe", () => {
    const dir = fixture();
    for (const name of ["Scuttle.exe", "scuttle-bun.exe", "uninstall.exe"]) write(dir, name);
    writeResources(dir, ".");
    const layout = resolveBundleLayout(dir);
    expect(layout.executable).toBe(NodePath.join(dir, "Scuttle.exe"));
    expect(layout.bunRuntime).toBe(NodePath.join(dir, "scuttle-bun.exe"));
    expect(layout.serverScript).toBe(NodePath.join(dir, "server/server.mjs"));
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("reads a macOS app from its Info.plist and Contents/Resources", () => {
    const dir = NodePath.join(fixture(), "Scuttle.app");
    write(
      dir,
      "Contents/Info.plist",
      "<plist><dict><key>CFBundleExecutable</key>\n<string>scuttle</string></dict></plist>",
    );
    write(dir, "Contents/MacOS/scuttle");
    write(dir, "Contents/MacOS/scuttle-bun");
    writeResources(dir, "Contents/Resources");
    const layout = resolveBundleLayout(dir);
    expect(layout.executable).toBe(NodePath.join(dir, "Contents/MacOS/scuttle"));
    expect(layout.webDistDir).toBe(NodePath.join(dir, "Contents/Resources/web"));
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("reads an extracted AppImage or .deb with resources under usr/lib", () => {
    const dir = fixture();
    write(dir, "usr/bin/scuttle");
    write(dir, "usr/bin/scuttle-bun");
    writeResources(dir, "usr/lib/Scuttle");
    const layout = resolveBundleLayout(dir);
    expect(layout.executable).toBe(NodePath.join(dir, "usr/bin/scuttle"));
    expect(layout.skillsRoot).toBe(NodePath.join(dir, "usr/lib/Scuttle/astack"));
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("reports the missing sidecar and resources instead of passing", () => {
    const dir = fixture();
    write(dir, "Scuttle.exe");
    const failed = checkBundleLayout(resolveBundleLayout(dir))
      .filter((check) => !check.ok)
      .map((check) => check.label);
    expect(failed).toContain("scuttle-bun sidecar");
    expect(failed).toContain("server/server.mjs");
    expect(failed).toContain("astack/skills");
  });
});

describe("pickAppExecutable", () => {
  test("skips the sidecar and uninstaller", () => {
    expect(pickAppExecutable(["scuttle-bun.exe", "Scuttle.exe", "uninstall.exe"])).toBe(
      "Scuttle.exe",
    );
    expect(pickAppExecutable(["scuttle", "scuttle-bun"])).toBe("scuttle");
    expect(pickAppExecutable(["scuttle-bun"])).toBeNull();
  });
});

describe("readPlistExecutable", () => {
  test("reads CFBundleExecutable from an XML plist", () => {
    expect(readPlistExecutable("<key>CFBundleExecutable</key>\n\t<string>Scuttle</string>")).toBe(
      "Scuttle",
    );
    expect(readPlistExecutable("<dict></dict>")).toBeNull();
  });
});
