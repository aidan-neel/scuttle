import { encodePngPixels, type Rgb } from "./png.ts";

export const SCREEN = { width: 390, height: 844 } as const;

export const MOCK_DEVICE = {
  id: "MOCK-IPHONE-16-PRO",
  name: "iPhone 16 Pro",
  version: "iOS 18.4",
} as const;

export interface ScreenState {
  readonly appearance: "light" | "dark";
  readonly frame: number;
  readonly lastTap: { readonly x: number; readonly y: number; readonly at: number } | null;
  readonly typed: number;
  readonly now: number;
}

interface Box {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: Rgb;
}

const ICON = 60;
const COLUMNS = [27, 119, 211, 303];
const APPS: ReadonlyArray<readonly [string, Rgb]> = [
  ["Messages", [52, 199, 89]],
  ["Calendar", [242, 242, 247]],
  ["Photos", [255, 159, 10]],
  ["Camera", [142, 142, 147]],
  ["Maps", [90, 200, 250]],
  ["Weather", [10, 132, 255]],
  ["Clock", [28, 28, 30]],
  ["Notes", [255, 214, 10]],
  ["Reminders", [255, 69, 58]],
  ["Settings", [99, 99, 102]],
  ["Wallet", [20, 20, 24]],
  ["Health", [255, 55, 95]],
  ["Expo Go", [94, 92, 230]],
  ["Podcasts", [191, 90, 242]],
  ["TV", [44, 44, 46]],
  ["Books", [255, 149, 0]],
];
const DOCK_APPS: ReadonlyArray<readonly [string, Rgb]> = [
  ["Phone", [48, 209, 88]],
  ["Safari", [10, 132, 255]],
  ["Mail", [64, 156, 255]],
  ["Music", [255, 45, 85]],
];

const SEARCH: Box = {
  label: "Search",
  x: 120,
  y: 676,
  width: 150,
  height: 30,
  color: [255, 255, 255],
};
const DOCK = { x: 12, y: 736, width: 366, height: 92 } as const;

export const APP_BOXES: ReadonlyArray<Box> = [
  ...APPS.map(([label, color], index) => ({
    label,
    color,
    x: COLUMNS[index % 4] ?? 0,
    y: 82 + Math.floor(index / 4) * 102,
    width: ICON,
    height: ICON,
  })),
  ...DOCK_APPS.map(([label, color], index) => ({
    label,
    color,
    x: COLUMNS[index] ?? 0,
    y: DOCK.y + 16,
    width: ICON,
    height: ICON,
  })),
];

/** The serve-sim `/ax` payload: one full-screen root whose children are the visible controls. */
export const axTree = () => [
  {
    type: "Application",
    AXLabel: "SpringBoard",
    frame: { x: 0, y: 0, ...SCREEN },
    children: [...APP_BOXES, SEARCH].map((box) => ({
      type: box === SEARCH ? "SearchField" : "Button",
      AXLabel: box.label,
      AXUniqueId: `mock.${box.label.toLowerCase().replaceAll(" ", "-")}`,
      frame: { x: box.x, y: box.y, width: box.width, height: box.height },
      children: [],
    })),
  },
];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

class Canvas {
  readonly pixels = new Uint8Array(SCREEN.width * SCREEN.height * 3);

  set(x: number, y: number, color: Rgb, alpha = 1) {
    if (x < 0 || y < 0 || x >= SCREEN.width || y >= SCREEN.height) return;
    const i = (y * SCREEN.width + x) * 3;
    const base: Rgb = [this.pixels[i] ?? 0, this.pixels[i + 1] ?? 0, this.pixels[i + 2] ?? 0];
    this.pixels.set(alpha >= 1 ? color : mix(base, color, alpha), i);
  }

  rect(x: number, y: number, width: number, height: number, color: Rgb, radius = 0, alpha = 1) {
    for (let py = y; py < y + height; py++) {
      for (let px = x; px < x + width; px++) {
        const dx = Math.max(x + radius - px, 0, px - (x + width - 1 - radius));
        const dy = Math.max(y + radius - py, 0, py - (y + height - 1 - radius));
        if (dx * dx + dy * dy <= radius * radius) this.set(px, py, color, alpha);
      }
    }
  }

  ring(cx: number, cy: number, radius: number, thickness: number, color: Rgb, alpha: number) {
    for (let py = cy - radius; py <= cy + radius; py++) {
      for (let px = cx - radius; px <= cx + radius; px++) {
        const distance = Math.hypot(px - cx, py - cy);
        if (distance <= radius && distance >= radius - thickness) this.set(px, py, color, alpha);
      }
    }
  }
}

const WALLPAPER: Record<ScreenState["appearance"], readonly [Rgb, Rgb]> = {
  light: [
    [255, 196, 160],
    [120, 160, 255],
  ],
  dark: [
    [24, 20, 64],
    [6, 70, 84],
  ],
};

const wallpapers = new Map<ScreenState["appearance"], Uint8Array>();

const paintWallpaper = (canvas: Canvas, appearance: ScreenState["appearance"]) => {
  let cached = wallpapers.get(appearance);
  if (cached === undefined) {
    const [top, bottom] = WALLPAPER[appearance];
    const fresh = new Canvas();
    for (let y = 0; y < SCREEN.height; y++) {
      const color = mix(top, bottom, y / SCREEN.height);
      for (let x = 0; x < SCREEN.width; x++) fresh.set(x, y, color);
    }
    cached = fresh.pixels;
    wallpapers.set(appearance, cached);
  }
  canvas.pixels.set(cached);
};

const paintStatusBar = (canvas: Canvas, state: ScreenState) => {
  const ink: Rgb = state.appearance === "dark" ? [255, 255, 255] : [20, 20, 24];
  canvas.rect(34, 18, 54, 14, ink, 6);
  canvas.rect(126, 11, 138, 36, [0, 0, 0], 18);
  canvas.rect(300, 20, 18, 10, ink, 2);
  canvas.rect(324, 18, 34, 14, ink, 4);
  const sweep = (state.frame * 6) % 260;
  canvas.rect(65, 58, 260, 4, ink, 2, 0.2);
  canvas.rect(65 + Math.min(sweep, 220), 58, 40, 4, ink, 2, 0.8);
};

const paintIcons = (canvas: Canvas, state: ScreenState) => {
  canvas.rect(DOCK.x, DOCK.y, DOCK.width, DOCK.height, [255, 255, 255], 32, 0.28);
  for (const box of APP_BOXES) {
    canvas.rect(box.x, box.y, box.width, box.height, box.color, 14);
    canvas.rect(box.x + 18, box.y + 18, 24, 24, [255, 255, 255], 6, 0.45);
    if (APPS.some(([label]) => label === box.label)) {
      const ink: Rgb = state.appearance === "dark" ? [235, 235, 245] : [30, 30, 36];
      canvas.rect(box.x + 8, box.y + ICON + 8, ICON - 16, 5, ink, 2, 0.75);
    }
  }
};

const paintSearch = (canvas: Canvas, state: ScreenState) => {
  canvas.rect(SEARCH.x, SEARCH.y, SEARCH.width, SEARCH.height, [255, 255, 255], 15, 0.32);
  const shown = Math.min(state.typed, 14);
  for (let i = 0; i < shown; i++) {
    canvas.rect(SEARCH.x + 14 + i * 9, SEARCH.y + 10, 6, 10, [255, 255, 255], 2, 0.95);
  }
  if (state.frame % 10 < 5)
    canvas.rect(SEARCH.x + 14 + shown * 9, SEARCH.y + 7, 2, 16, [255, 255, 255]);
};

const paintTap = (canvas: Canvas, state: ScreenState) => {
  const tap = state.lastTap;
  if (tap === null) return;
  const age = state.now - tap.at;
  if (age > 900) return;
  const cx = Math.round(tap.x * SCREEN.width);
  const cy = Math.round(tap.y * SCREEN.height);
  canvas.rect(cx - 9, cy - 9, 18, 18, [255, 255, 255], 9, 0.9);
  canvas.ring(cx, cy, 14 + Math.round(age / 30), 3, [255, 255, 255], Math.max(0.1, 1 - age / 900));
};

/** One frame of a fake iOS home screen that moves every frame and shows taps and typing. */
export const renderScreen = (state: ScreenState): Buffer => {
  const canvas = new Canvas();
  paintWallpaper(canvas, state.appearance);
  paintStatusBar(canvas, state);
  paintIcons(canvas, state);
  paintSearch(canvas, state);
  paintTap(canvas, state);
  canvas.rect(128, 826, 134, 5, [255, 255, 255], 3, 0.85);

  return encodePngPixels(SCREEN.width, SCREEN.height, canvas.pixels);
};
