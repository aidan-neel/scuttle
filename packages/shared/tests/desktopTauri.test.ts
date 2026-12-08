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
} from "../../../scripts/desktop-tauri.ts";
import { nsisInstallArgs } from "../../../scripts/desktop-unpack.ts";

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
    expect(config.build).toEqual({ beforeBuildCommand: null, frontendDist: "resources/web" });
  });

  test("builds the dev channel as a separate app without updater artifacts", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.dev, { updaterArtifacts: false });
    expect(config.productName).toBe("Scuttle Dev");
    expect(config.identifier).toBe("dev.scuttle.app.dev");
    expect(config.bundle.createUpdaterArtifacts).toBe(false);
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
    deb: ["Scuttle_0.6.0_amd64.deb", "Scuttle_0.6.0_amd64"],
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
    ]);
  });
});

describe("tauriBuildArgs", () => {
  test("passes the staged overlay config and the platform bundles", () => {
    expect(tauriBuildArgs("windows")).toEqual([
      "build",
      "--config",
      "src-tauri/tauri.bundle.conf.json",
      "--bundles",
      "nsis",
    ]);
    expect(tauriBuildArgs("macos").at(-1)).toBe("app,dmg");
    expect(tauriBuildArgs("linux").at(-1)).toBe("appimage,deb");
  });
});

describe("nsisInstallArgs", () => {
  test("installs silently and puts /D= last", () => {
    expect(nsisInstallArgs(undefined)).toEqual(["/S"]);
    expect(nsisInstallArgs("C:\\Users\\me\\Scuttle")).toEqual(["/S", "/D=C:\\Users\\me\\Scuttle"]);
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
