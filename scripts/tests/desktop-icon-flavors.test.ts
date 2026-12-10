import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  orangeFromBlueSvg,
  parseIconFlavor,
  rotateHexHue,
  tauriIconConfig,
} from "../desktop-icon-flavors.ts";
import { renderBundleConfig, renderDevConfig } from "../desktop-tauri.ts";
import { DESKTOP_CHANNEL_META } from "../desktop-compile-args.ts";

const ASSETS = NodePath.join(import.meta.dirname, "../../apps/desktop/assets");
const TAURI_DIR = NodePath.join(import.meta.dirname, "../../apps/desktop/src-tauri");

const rgbOf = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return { r: r ?? 0, g: g ?? 0, b: b ?? 0 };
};

describe("icon flavor per build", () => {
  it("gives compiled Scuttle Dev the light blue icons in the app and NSIS installer", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.dev, { updaterArtifacts: false });

    expect(config.bundle).toMatchObject(tauriIconConfig("dev"));
    expect(tauriIconConfig("dev").windows.nsis.installerIcon).toBe("icons-dev/icon.ico");
  });

  it("gives the tauri dev shell the orange dev server icons", () => {
    const config = renderDevConfig("http://127.0.0.1:5173");

    expect(config.bundle.icon).toEqual([
      "icons-dev-server/32x32.png",
      "icons-dev-server/128x128.png",
      "icons-dev-server/128x128@2x.png",
      "icons-dev-server/icon.icns",
      "icons-dev-server/icon.ico",
    ]);
    expect(config.build).toEqual({ devUrl: "http://127.0.0.1:5173", beforeDevCommand: null });
  });

  it("leaves the stable app on the icons in tauri.conf.json", () => {
    const config = renderBundleConfig(DESKTOP_CHANNEL_META.stable, { updaterArtifacts: true });

    expect(config.bundle).not.toHaveProperty("icon");
    expect(tauriIconConfig("stable").icon[0]).toBe("icons/32x32.png");
  });

  it("ships every icon file each flavor's config points at", () => {
    for (const flavor of ["stable", "dev", "dev-server"] as const) {
      const { icon, windows } = tauriIconConfig(flavor);
      for (const file of [...icon, windows.nsis.installerIcon]) {
        expect(NodeFS.existsSync(NodePath.join(TAURI_DIR, file))).toBe(true);
      }
    }
  });

  it("rejects an unknown flavor and names the valid ones", () => {
    expect(parseIconFlavor("dev-server")).toBe("dev-server");
    expect(() => parseIconFlavor("beta")).toThrow("stable, dev, or dev-server");
  });
});

describe("orangeFromBlueSvg", () => {
  it("turns the blue tile orange while keeping its lightness", () => {
    const orange = rgbOf(rotateHexHue("#3d8cff", -187));

    expect(orange.r).toBe(255);
    expect(orange.r).toBeGreaterThan(orange.g);
    expect(orange.g).toBeGreaterThan(orange.b);
  });

  it("leaves pure white and grays unchanged", () => {
    expect(rotateHexHue("#ffffff", -187)).toBe("#ffffff");
    expect(rotateHexHue("#808080", -187)).toBe("#808080");
  });

  it("recolors every hex color in the Dev artwork and keeps the shapes", () => {
    const blue = NodeFS.readFileSync(NodePath.join(ASSETS, "icon-dev.svg"), "utf8");
    const orange = orangeFromBlueSvg(blue);
    const strip = (svg: string) => svg.replace(/#[0-9a-f]{6}/gi, "#");

    expect(strip(orange)).toBe(strip(blue));
    expect(orange).not.toContain("#3d8cff");
    expect(orange).toContain("#ff993d");
  });
});
