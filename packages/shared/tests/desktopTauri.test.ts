import { describe, expect, test } from "bun:test";
import {
  DESKTOP_CHANNEL_META,
  parseDesktopCompileArgs,
} from "../../../scripts/desktop-compile-args.ts";
import {
  parseRustHostTriple,
  renderBundleConfig,
  selectReleaseArtifacts,
  sidecarFileName,
  tauriBuildArgs,
  tauriSigningEnv,
  WSL_MIRROR_SOURCES,
} from "../../../scripts/desktop-tauri.ts";
import {
  nsisInstallArgs,
  nsisLaunchScript,
  nsisUninstallArgs,
} from "../../../scripts/desktop-unpack.ts";
import {
  bunWindowsDownloadUrls,
  findWindowsExecutable,
  parseBunWindowsSha256,
  windowsBunCommand,
} from "../../../scripts/desktop-wsl.ts";

const RUSTC_VV = `rustc 1.94.1 (e408947bf 2026-03-25)
binary: rustc
commit-hash: e408947bfd200af42db322daf0fadfe7e26d3bd1
host: x86_64-pc-windows-msvc
release: 1.94.1
LLVM version: 20.1.8
`;

describe("parseRustHostTriple", () => {
  test("reads the host triple from rustc -vV", () => {
    expect(parseRustHostTriple(RUSTC_VV)).toBe("x86_64-pc-windows-msvc");
  });

  test("explains how to fix a missing toolchain", () => {
    expect(() => parseRustHostTriple("rustc 1.94.1\n")).toThrow("rustup toolchain install");
  });
});

describe("sidecarFileName", () => {
  test("adds the target triple Tauri expects, with .exe only on Windows", () => {
    expect(sidecarFileName("x86_64-pc-windows-msvc")).toBe(
      "scuttle-bun-x86_64-pc-windows-msvc.exe",
    );
    expect(sidecarFileName("aarch64-apple-darwin")).toBe("scuttle-bun-aarch64-apple-darwin");
    expect(sidecarFileName("x86_64-unknown-linux-gnu")).toBe(
      "scuttle-bun-x86_64-unknown-linux-gnu",
    );
  });
});

describe("renderBundleConfig", () => {
  test("ships the stable app with the sidecar, resources, and signed updater artifacts", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.stable, { updaterArtifacts: true });
    expect(config.productName).toBe("Scuttle");
    expect(config.identifier).toBe("dev.scuttle.app");
    expect(config.version).toBe(DESKTOP_CHANNEL_META.stable.version);
    expect(config.bundle.externalBin).toEqual(["binaries/scuttle-bun"]);
    expect(config.bundle.resources).toEqual({
      "resources/server/": "server/",
      "resources/web/": "web/",
      "resources/astack/": "astack/",
    });
    expect(config.bundle.createUpdaterArtifacts).toBe(true);
    expect(config.build).toEqual({ beforeBuildCommand: null });
    expect(config.bundle).not.toHaveProperty("icon");
    expect(config.bundle).not.toHaveProperty("windows");
  });

  test("builds the dev channel as a separate app without updater artifacts", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.dev, { updaterArtifacts: false });
    expect(config.productName).toBe("Scuttle Dev");
    expect(config.identifier).toBe("dev.scuttle.app.dev");
    expect(config.bundle.createUpdaterArtifacts).toBe(false);
  });

  test("gives the compiled dev channel the light blue icon in the app and NSIS installer", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.dev, { updaterArtifacts: false });
    expect(config.bundle).toMatchObject({
      icon: [
        "icons-dev/32x32.png",
        "icons-dev/128x128.png",
        "icons-dev/128x128@2x.png",
        "icons-dev/icon.icns",
        "icons-dev/icon.ico",
      ],
      windows: { nsis: { installerIcon: "icons-dev/icon.ico" } },
    });
  });
});

describe("tauriSigningEnv", () => {
  test("refuses updater artifacts without the signing key", () => {
    expect(() => tauriSigningEnv("windows", {}, true)).toThrow("TAURI_SIGNING_PRIVATE_KEY");
    expect(tauriSigningEnv("windows", { TAURI_SIGNING_PRIVATE_KEY: "key" }, true)).toEqual({});
  });

  test("signs macOS ad hoc unless a Developer ID identity is set", () => {
    expect(tauriSigningEnv("macos", {}, false)).toEqual({ APPLE_SIGNING_IDENTITY: "-" });
    expect(tauriSigningEnv("macos", { APPLE_SIGNING_IDENTITY: "Developer ID" }, false)).toEqual({});
    expect(tauriSigningEnv("linux", {}, false)).toEqual({});
  });
});

describe("selectReleaseArtifacts", () => {
  const listing: Record<string, readonly string[]> = {
    nsis: ["Scuttle_0.6.0_x64-setup.exe", "Scuttle_0.6.0_x64-setup.exe.sig", "nsis-web"],
    dmg: ["Scuttle_0.6.0_aarch64.dmg", "bundle_dmg.sh"],
    macos: ["Scuttle.app", "Scuttle.app.tar.gz", "Scuttle.app.tar.gz.sig"],
    appimage: [
      "Scuttle_0.6.0_amd64.AppImage",
      "Scuttle_0.6.0_amd64.AppImage.sig",
      "scuttle.AppDir",
    ],
    deb: ["Scuttle_0.6.0_amd64.deb", "Scuttle_0.6.0_amd64.deb.sig", "Scuttle_0.6.0_amd64"],
  };
  const listDir = (dir: string) => listing[dir] ?? [];

  test("keeps each platform's installers and updater signatures, never build leftovers", () => {
    expect(selectReleaseArtifacts("windows", listDir)).toEqual([
      "nsis/Scuttle_0.6.0_x64-setup.exe",
      "nsis/Scuttle_0.6.0_x64-setup.exe.sig",
    ]);
    expect(selectReleaseArtifacts("macos", listDir)).toEqual([
      "dmg/Scuttle_0.6.0_aarch64.dmg",
      "macos/Scuttle.app.tar.gz",
      "macos/Scuttle.app.tar.gz.sig",
    ]);
    expect(selectReleaseArtifacts("linux", listDir)).toEqual([
      "appimage/Scuttle_0.6.0_amd64.AppImage",
      "appimage/Scuttle_0.6.0_amd64.AppImage.sig",
      "deb/Scuttle_0.6.0_amd64.deb",
      "deb/Scuttle_0.6.0_amd64.deb.sig",
    ]);
  });
});

describe("tauriBuildArgs", () => {
  test("passes the staged overlay config and the platform bundles", () => {
    expect(tauriBuildArgs("windows")).toEqual([
      "build",
      "--config",
      "src-tauri/tauri.staged.conf.json",
      "--bundles",
      "nsis",
    ]);
    expect(tauriBuildArgs("macos").at(-1)).toBe("app,dmg");
    expect(tauriBuildArgs("linux").at(-1)).toBe("appimage,deb");
  });
});

describe("NSIS command line", () => {
  const spaced = "C:\\Users\\me\\AppData\\Local\\Scuttle Dev";

  const argumentList = (script: string) => /-ArgumentList '((?:[^']|'')*)' /.exec(script)?.[1];

  test("installs silently with an unquoted /D= as the final argument", () => {
    expect(nsisInstallArgs(undefined)).toEqual(["/S"]);
    expect(nsisInstallArgs(spaced)).toEqual(["/S", `/D=${spaced}`]);

    const script = nsisLaunchScript("C:\\Temp\\Scuttle-setup.exe", nsisInstallArgs(spaced));
    expect(argumentList(script)).toBe(`/S /D=${spaced}`);
    expect(script).not.toContain('"');
  });

  test("waits for the uninstaller with an unquoted _?= as the final argument", () => {
    expect(nsisUninstallArgs(undefined)).toEqual(["/S"]);

    const script = nsisLaunchScript(`${spaced}\\uninstall.exe`, nsisUninstallArgs(spaced));
    expect(argumentList(script)).toBe(`/S _?=${spaced}`);
    expect(script).not.toContain('"');
  });

  test("escapes only single quotes for PowerShell and returns the installer's exit code", () => {
    const dir = "C:\\Users\\O'Brien\\Scuttle Dev";
    const script = nsisLaunchScript(`${dir}\\uninstall.exe`, nsisInstallArgs(dir));
    expect(script).toContain("-FilePath 'C:\\Users\\O''Brien\\Scuttle Dev\\uninstall.exe'");
    expect(argumentList(script)).toBe("/S /D=C:\\Users\\O''Brien\\Scuttle Dev");
    expect(script).toContain("exit $process.ExitCode");
  });
});

describe("parseDesktopCompileArgs", () => {
  test("defaults to installing the dev channel without updater signing", () => {
    expect(parseDesktopCompileArgs([])).toMatchObject({
      env: "dev",
      install: true,
      launch: false,
      updaterArtifacts: false,
    });
  });

  test("reads the release build flags the workflows pass", () => {
    expect(
      parseDesktopCompileArgs(["--", "--env=stable", "--no-install", "--updater-artifacts"]),
    ).toMatchObject({ env: "stable", install: false, updaterArtifacts: true });
  });

  test("rejects the retired canary channel and unknown flags", () => {
    expect(() => parseDesktopCompileArgs(["--env=canary"])).toThrow("Expected dev or stable");
    expect(() => parseDesktopCompileArgs(["--installer"])).toThrow('Unknown option "--installer"');
    expect(() => parseDesktopCompileArgs(["--purge-data"])).toThrow("only works with --uninstall");
  });
});

describe("WSL Windows tool resolution", () => {
  test("prefers Windows PATH hits before checking default install folders", async () => {
    let checkedFallback = false;
    const found = await findWindowsExecutable("bun", ["C:\\Users\\me\\.bun\\bin\\bun.exe"], {
      where: async () => "C:\\Program Files\\Bun\\bun.exe",
      exists: async () => {
        checkedFallback = true;
        return true;
      },
    });
    expect(found).toEqual({ winPath: "C:\\Program Files\\Bun\\bun.exe", fromPath: true });
    expect(checkedFallback).toBe(false);
  });

  test("falls back to default Windows install folders when where fails", async () => {
    const found = await findWindowsExecutable("rustc", ["C:\\Users\\me\\.cargo\\bin\\rustc.exe"], {
      where: async () => undefined,
      exists: async (candidate) => candidate === "C:\\Users\\me\\.cargo\\bin\\rustc.exe",
    });
    expect(found).toEqual({ winPath: "C:\\Users\\me\\.cargo\\bin\\rustc.exe", fromPath: false });
  });

  test("returns undefined when the executable is missing from both PATH and fallback folders", async () => {
    const found = await findWindowsExecutable("bun", ["C:\\Users\\me\\.bun\\bin\\bun.exe"], {
      where: async () => undefined,
      exists: async () => false,
    });
    expect(found).toBeUndefined();
  });

  test("runs Windows bun directly when tools are on PATH and prepends PATH via PowerShell otherwise", () => {
    const direct = windowsBunCommand(
      {
        bunWinPath: "C:\\Users\\me\\.bun\\bin\\bun.exe",
        bunExeExecPath: "/mnt/c/Users/me/.bun/bin/bun.exe",
        extraWinPathDirs: [],
      },
      ["x", "@tauri-apps/cli@2", "build"],
    );
    expect(direct).toEqual(["/mnt/c/Users/me/.bun/bin/bun.exe", "x", "@tauri-apps/cli@2", "build"]);

    const wrapped = windowsBunCommand(
      {
        bunWinPath: "C:\\Users\\me\\.bun\\bin\\bun.exe",
        bunExeExecPath: "/mnt/c/Users/me/.bun/bin/bun.exe",
        extraWinPathDirs: ["C:\\Users\\me\\.bun\\bin", "C:\\Users\\me\\.cargo\\bin"],
      },
      ["x", "@tauri-apps/cli@2", "build"],
    );
    expect(wrapped.slice(0, 3)).toEqual(["powershell.exe", "-NoProfile", "-EncodedCommand"]);
    const script = Buffer.from(wrapped[3] ?? "", "base64").toString("utf16le");
    expect(script).toContain(
      "$env:PATH = 'C:\\Users\\me\\.bun\\bin;C:\\Users\\me\\.cargo\\bin;' + $env:PATH",
    );
    expect(script).toContain(
      "& 'C:\\Users\\me\\.bun\\bin\\bun.exe' 'x' '@tauri-apps/cli@2' 'build'; exit $LASTEXITCODE",
    );
  });

  test("builds pinned Windows Bun download URLs and parses SHASUMS256.txt", () => {
    expect(bunWindowsDownloadUrls("1.4.4")).toEqual({
      assetName: "bun-windows-x64.zip",
      zipUrl: "https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-windows-x64.zip",
      shaUrl: "https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/SHASUMS256.txt",
    });

    const sums = [
      "0f20ce6674d4f2dbcc8c5d59fdf99f7ba45f8c3b367e0f5781cbfa30a1c78d99  bun-windows-x64-baseline.zip",
      "CD2C0FCCC78F3EDE1F50CA827A15F063EDA13D4D150A3D0674F4F6E323D864A5  bun-windows-x64.zip",
    ].join("\n");
    expect(parseBunWindowsSha256(sums)).toBe(
      "cd2c0fccc78f3ede1f50ca827a15f063eda13d4d150a3d0674f4f6e323d864a5",
    );
    expect(() => parseBunWindowsSha256("0".repeat(64) + "  other.zip\n")).toThrow(
      "bun-windows-x64.zip",
    );
  });

  test("mirrors the desktop boot frontend alongside the Rust workspace for WSL builds", () => {
    expect(WSL_MIRROR_SOURCES).toContain("apps/desktop/boot");
    expect(WSL_MIRROR_SOURCES).toContain("apps/desktop/src-tauri");
  });
});
