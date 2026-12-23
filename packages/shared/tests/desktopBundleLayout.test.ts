import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DESKTOP_CHANNEL_META } from "../../../scripts/desktop-compile-args.ts";
import { bundleServerEntrypoint } from "../../../scripts/desktop-payload.ts";
import { speechRuntimePackages } from "../../../scripts/desktop-speech.ts";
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

const writeResources = (
  root: string,
  resourcesRel: string,
  platform: NodeJS.Platform,
  arch = process.arch,
) => {
  const at = (rel: string) => NodePath.join(resourcesRel, rel);
  const packages = speechRuntimePackages(platform, arch);
  write(root, at("server/server.mjs"), 'import "node:fs";\nconsole.log("server");\n');
  write(root, at("server/stdioBridge.mjs"), 'console.log("bridge");\n');
  write(root, at(`server/node_modules/${packages.transcribe}/dist/index.js`), "export {};\n");
  write(root, at(`server/node_modules/${packages.koffi}/index.js`), "module.exports = {};\n");
  write(root, at(`server/node_modules/${packages.backend}/contract.json`), "{}\n");
  write(root, at(`server/node_modules/${packages.koffiNative}/package.json`), '{"name":"koffi"}\n');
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
    writeResources(dir, ".", "win32");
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
    writeResources(dir, "Contents/Resources", "darwin");
    const layout = resolveBundleLayout(dir);
    expect(layout.executable).toBe(NodePath.join(dir, "Contents/MacOS/scuttle"));
    expect(layout.webDistDir).toBe(NodePath.join(dir, "Contents/Resources/web"));
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("reads an extracted AppImage or .deb with resources under usr/lib", () => {
    const dir = fixture();
    write(dir, "usr/bin/scuttle");
    write(dir, "usr/bin/scuttle-bun");
    writeResources(dir, "usr/lib/Scuttle", "linux");
    const layout = resolveBundleLayout(dir);
    expect(layout.executable).toBe(NodePath.join(dir, "usr/bin/scuttle"));
    expect(layout.skillsRoot).toBe(NodePath.join(dir, "usr/lib/Scuttle/astack"));
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("reads the bundle architecture from the sidecar binary", () => {
    const dir = fixture();
    const pe = Buffer.alloc(0x100);
    pe.writeUInt16LE(0x5a4d, 0);
    pe.writeUInt32LE(0x80, 0x3c);
    pe.write("PE\0\0", 0x80, "latin1");
    pe.writeUInt16LE(0xaa64, 0x84);
    write(dir, "Scuttle.exe");
    NodeFS.writeFileSync(NodePath.join(dir, "scuttle-bun.exe"), pe);
    writeResources(dir, ".", "win32", "arm64");
    const layout = resolveBundleLayout(dir);
    expect(layout.arch).toBe("arm64");
    expect(checkBundleLayout(layout).filter((check) => !check.ok)).toEqual([]);
  });

  test("fails the speech runtime check when any staged piece is missing", () => {
    const packages = speechRuntimePackages("win32", process.arch);
    const remove = (dir: string, rel: string) =>
      NodeFS.rmSync(NodePath.join(dir, rel), { recursive: true });
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly breakBundle: (dir: string) => void;
    }> = [
      {
        name: "transcribe-cpp",
        breakBundle: (dir) =>
          remove(dir, `server/node_modules/${packages.transcribe}/dist/index.js`),
      },
      {
        name: "koffi",
        breakBundle: (dir) => remove(dir, `server/node_modules/${packages.koffi}/index.js`),
      },
      {
        name: "backend package",
        breakBundle: (dir) => remove(dir, `server/node_modules/${packages.backend}`),
      },
      {
        name: "backend contract",
        breakBundle: (dir) => remove(dir, `server/node_modules/${packages.backend}/contract.json`),
      },
      {
        name: "a second backend",
        breakBundle: (dir) =>
          write(dir, "server/node_modules/@transcribe-cpp/extra/contract.json", "{}"),
      },
      {
        name: "koffi native package",
        breakBundle: (dir) => remove(dir, `server/node_modules/${packages.koffiNative}`),
      },
    ];
    for (const testCase of cases) {
      const dir = fixture();
      write(dir, "Scuttle.exe");
      write(dir, "scuttle-bun.exe");
      writeResources(dir, ".", "win32");
      testCase.breakBundle(dir);
      const failed = checkBundleLayout(resolveBundleLayout(dir)).filter((check) => !check.ok);
      expect(failed.map((check) => check.label)).toEqual(["server speech runtime"]);
    }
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
