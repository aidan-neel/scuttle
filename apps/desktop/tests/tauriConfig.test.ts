import { describe, expect, it } from "bun:test";

const read = (path: string) => Bun.file(new URL(path, import.meta.url));
const config: unknown = await read("../src-tauri/tauri.conf.json").json();
const overlay: unknown = await read("../src-tauri/tauri.bundle.conf.json").json();
const packageJson: unknown = await read("../package.json").json();
const cargoToml = await read("../src-tauri/Cargo.toml").text();
const bootHtml = await read("../boot/index.html").text();
const capability: unknown = await read("../src-tauri/capabilities/default.json").json();
const nsisHooks = await read("../src-tauri/nsis-hooks.nsh").text();

const field = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (current, key) =>
      typeof current === "object" && current !== null ? Reflect.get(current, key) : undefined,
    value,
  );

describe("tauri config", () => {
  it("keeps one version across package.json, tauri.conf.json, and Cargo.toml", () => {
    const version = field(packageJson, "version");

    expect(field(config, "version")).toBe(version);
    expect(cargoToml).toContain(`version = "${String(version)}"`);
  });

  it("leaves bundle-only inputs to the overlay so a fresh checkout compiles", () => {
    expect(field(config, "bundle", "externalBin")).toBeUndefined();
    expect(field(config, "bundle", "resources")).toBeUndefined();
    expect(field(overlay, "bundle", "externalBin")).toEqual(["binaries/scuttle-bun"]);
    expect(field(overlay, "bundle", "resources")).toEqual({
      "resources/server/": "server/",
      "resources/web/": "web/",
      "resources/astack/": "astack/",
    });
  });

  it("ships signed updater artifacts from the release feed", () => {
    expect(field(config, "bundle", "createUpdaterArtifacts")).toBe(true);
    expect(field(config, "plugins", "updater", "endpoints")).toEqual([
      "https://github.com/aidan-neel/scuttle/releases/latest/download/latest.json",
    ]);
    expect(String(field(config, "plugins", "updater", "pubkey")).length).toBeGreaterThan(100);
  });

  it("embeds the Scuttle icon in the NSIS installer", async () => {
    expect(field(config, "bundle", "windows", "nsis", "installerIcon")).toBe("icons/icon.ico");
    expect(await read("../src-tauri/icons/icon.ico").exists()).toBe(true);
  });

  it("ships every icon the compiled Dev and dev server overlays point at", async () => {
    const files = [
      "32x32.png",
      "128x128.png",
      "128x128@2x.png",
      "icon.png",
      "icon.icns",
      "icon.ico",
    ];
    for (const dir of ["icons-dev", "icons-dev-server"]) {
      for (const file of files) {
        expect(await read(`../src-tauri/${dir}/${file}`).exists()).toBe(true);
      }
    }
  });

  it("keeps the boot screen self-contained and under 12 KB", () => {
    expect(new TextEncoder().encode(bootHtml).byteLength).toBeLessThan(12 * 1024);
    expect(bootHtml).not.toMatch(/\b(?:src|href)=|url\(|@import/);
  });

  it("styles the blueprint boot screen for the compiled dev build only", () => {
    expect(bootHtml).toContain(':root[data-flavor="dev"]');
    expect(bootHtml).toContain("#2872ec");
    expect(bootHtml).not.toContain(':root[data-flavor="dev-server"]');
    expect(bootHtml).not.toContain("#ec8b28");
    expect(bootHtml).toMatch(
      /:root\[data-flavor="dev"\] \{[^}]*--sheen: rgb\(255 255 255 \/ 72%\);/,
    );
  });

  it("keeps the dev blueprint error state readable over a dark scrim", () => {
    expect(bootHtml).toContain(':root[data-flavor] main[data-mood="error"] .reticle');
    expect(bootHtml).toContain(':root[data-flavor] main[data-mood="error"] .note');
    expect(bootHtml).toContain("background: rgb(10 24 62 / 84%)");
    expect(bootHtml).toContain("color: #e6efff");
    expect(bootHtml).toContain("background: rgb(255 255 255 / 16%)");
  });

  it("drags the boot window only from its top strip, not from the whole screen", () => {
    expect(bootHtml).not.toMatch(/<main[^>]*desktop-drag/);
    expect(bootHtml).toMatch(/<div class="desktop-drag titlebar"><\/div>/);
  });

  it("grants the bridge to no remote origin statically", () => {
    expect(field(capability, "local")).toBe(true);
    expect(field(capability, "remote")).toBeUndefined();
  });

  it("stops only this install folder's Bun sidecar before NSIS overwrites it", () => {
    expect(field(config, "bundle", "windows", "nsis", "installerHooks")).toBe("nsis-hooks.nsh");
    expect(nsisHooks).toContain("!macro NSIS_HOOK_PREINSTALL");
    expect(nsisHooks).toContain("$INSTDIR");
    expect(nsisHooks).toContain("scuttle-bun.exe");
    expect(nsisHooks).not.toContain("taskkill /F /IM scuttle-bun.exe");
  });
});
