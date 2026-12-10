import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { findChromiumExecutable } from "../apps/server/src/services/browser/findChromium.ts";
import {
  ICON_FLAVORS,
  type IconFlavor,
  orangeFromBlueSvg,
  parseIconFlavor,
} from "./desktop-icon-flavors.ts";

const ASSETS = NodePath.join(import.meta.dir, "../apps/desktop/assets");
const TAURI_DIR = NodePath.join(import.meta.dir, "../apps/desktop/src-tauri");
const WEB_DEV_ICONS = NodePath.join(import.meta.dir, "../apps/web/dev-icons");
const APPLE_TOUCH_SIZE = 180;

const ICONSET: ReadonlyArray<readonly [string, number]> = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];

const ICO_SIZES = [16, 32, 48, 64, 128, 256];

const TAURI_PNGS: ReadonlyArray<readonly [string, number]> = [
  ["32x32.png", 32],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 512],
];

const ICNS_TYPES: ReadonlyArray<readonly [string, number]> = [
  ["icp4", 16],
  ["icp5", 32],
  ["icp6", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
];

const render = (chromium: string, work: string, svg: string, size: number): Uint8Array => {
  const page = NodePath.join(work, `icon-${size}.html`);
  const out = NodePath.join(work, `icon-${size}.png`);
  NodeFS.writeFileSync(
    page,
    `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );

  const result = Bun.spawnSync([
    chromium,
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--default-background-color=00000000",
    `--window-size=${size},${size}`,
    `--screenshot=${out}`,
    `file://${page}`,
  ]);
  if (!NodeFS.existsSync(out)) {
    throw new Error(`Chromium did not render ${size}px: ${result.stderr.toString().trim()}`);
  }

  const png = new Uint8Array(NodeFS.readFileSync(out));
  const view = new DataView(png.buffer);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  if (width !== size || height !== size) {
    throw new Error(
      `Chromium rendered ${width}x${height} for ${size}px; it can't shrink the window that far.`,
    );
  }

  return png;
};

/** An ICO whose entries are PNGs, which Windows Vista and later read at every size. */
const packIco = (entries: ReadonlyArray<readonly [number, Uint8Array]>): Uint8Array => {
  const header = 6 + 16 * entries.length;
  const total = header + entries.reduce((sum, [, png]) => sum + png.length, 0);
  const ico = new Uint8Array(total);
  const view = new DataView(ico.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, entries.length, true);

  let offset = header;
  entries.forEach(([size, png], index) => {
    const at = 6 + 16 * index;
    view.setUint8(at, size >= 256 ? 0 : size);
    view.setUint8(at + 1, size >= 256 ? 0 : size);
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, png.length, true);
    view.setUint32(at + 12, offset, true);
    ico.set(png, offset);
    offset += png.length;
  });

  return ico;
};

/** An ICNS whose entries are PNGs, which macOS 10.7 and later read at every size. */
const packIcns = (entries: ReadonlyArray<readonly [string, Uint8Array]>): Uint8Array => {
  const total = 8 + entries.reduce((sum, [, png]) => sum + 8 + png.length, 0);
  const icns = new Uint8Array(total);
  const view = new DataView(icns.buffer);
  const ascii = new TextEncoder();
  icns.set(ascii.encode("icns"), 0);
  view.setUint32(4, total);

  let offset = 8;
  for (const [type, png] of entries) {
    icns.set(ascii.encode(type), offset);
    view.setUint32(offset + 4, 8 + png.length);
    icns.set(png, offset + 8);
    offset += 8 + png.length;
  }

  return icns;
};

const readSvg = (flavor: IconFlavor): string => {
  const read = (name: string) => NodeFS.readFileSync(NodePath.join(ASSETS, name), "utf8");
  if (flavor === "stable") return read("icon.svg");
  if (flavor === "dev") return read("icon-dev.svg");

  return orangeFromBlueSvg(read("icon-dev.svg"));
};

const flavorArg = process.argv.slice(2).find((arg) => arg.startsWith("--flavor="));
const flavor = parseIconFlavor(flavorArg?.slice("--flavor=".length) ?? "stable");
const svg = readSvg(flavor);

const chromium = findChromiumExecutable();
if (chromium === null) {
  throw new Error("No Chromium found. Install Chromium or set SCUTTLE_CHROMIUM_PATH.");
}

const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-icons-"));
const namedSizes = [...ICONSET, ...TAURI_PNGS, ...ICNS_TYPES].map(([, size]) => size);
const sizes = [...new Set([...namedSizes, ...ICO_SIZES, APPLE_TOUCH_SIZE])];
const rendered = new Map(sizes.map((size) => [size, render(chromium, work, svg, size)] as const));
const png = (size: number) => rendered.get(size) ?? new Uint8Array();
const ico = packIco(ICO_SIZES.map((size) => [size, png(size)] as const));

const writeTauriIcons = (dir: string) => {
  NodeFS.mkdirSync(dir, { recursive: true });
  for (const [name, size] of TAURI_PNGS) {
    NodeFS.writeFileSync(NodePath.join(dir, name), png(size));
  }
  NodeFS.writeFileSync(NodePath.join(dir, "icon.ico"), ico);
  NodeFS.writeFileSync(
    NodePath.join(dir, "icon.icns"),
    packIcns(ICNS_TYPES.map(([type, size]) => [type, png(size)] as const)),
  );
};

if (flavor === "stable") {
  for (const [name, size] of ICONSET) {
    NodeFS.writeFileSync(NodePath.join(ASSETS, "icon.iconset", name), png(size));
  }
  NodeFS.writeFileSync(NodePath.join(ASSETS, "icon.png"), png(512));
  NodeFS.writeFileSync(NodePath.join(ASSETS, "icon.ico"), ico);
} else {
  writeTauriIcons(NodePath.join(TAURI_DIR, ICON_FLAVORS[flavor].tauriDir));
}

if (flavor === "dev-server") {
  NodeFS.mkdirSync(WEB_DEV_ICONS, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(WEB_DEV_ICONS, "favicon.svg"), svg);
  NodeFS.writeFileSync(NodePath.join(WEB_DEV_ICONS, "favicon.ico"), ico);
  NodeFS.writeFileSync(NodePath.join(WEB_DEV_ICONS, "apple-touch-icon.png"), png(APPLE_TOUCH_SIZE));
}
NodeFS.rmSync(work, { recursive: true, force: true });
console.log(`Rendered the ${flavor} icons`);
