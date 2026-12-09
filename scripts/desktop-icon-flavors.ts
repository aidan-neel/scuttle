export type IconFlavor = "stable" | "dev" | "dev-server";

export const ICON_FLAVORS: Readonly<Record<IconFlavor, { readonly tauriDir: string }>> = {
  stable: { tauriDir: "icons" },
  dev: { tauriDir: "icons-dev" },
  "dev-server": { tauriDir: "icons-dev-server" },
};

export const parseIconFlavor = (raw: string): IconFlavor => {
  if (raw === "stable" || raw === "dev" || raw === "dev-server") return raw;
  throw new Error(`Invalid icon flavor "${raw}". Expected stable, dev, or dev-server.`);
};

export const tauriIconConfig = (flavor: IconFlavor) => {
  const dir = ICON_FLAVORS[flavor].tauriDir;

  return {
    icon: [
      `${dir}/32x32.png`,
      `${dir}/128x128.png`,
      `${dir}/128x128@2x.png`,
      `${dir}/icon.icns`,
      `${dir}/icon.ico`,
    ],
    windows: { nsis: { installerIcon: `${dir}/icon.ico` } },
  };
};

const BLUE_TO_ORANGE_DEGREES = -187;

const rgbToHsl = (r: number, g: number, b: number): readonly [number, number, number] => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return [0, 0, lightness];

  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const sector =
    max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;

  return [sector * 60, saturation, lightness];
};

const hslToRgb = (hue: number, saturation: number, lightness: number) => {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return lightness - (chroma / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };

  return [channel(0), channel(8), channel(4)] as const;
};

export const rotateHexHue = (hex: string, degrees: number): string => {
  const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  const [hue, saturation, lightness] = rgbToHsl(channel(1), channel(3), channel(5));
  const rotated = (((hue + degrees) % 360) + 360) % 360;
  const toHex = (value: number) =>
    Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${hslToRgb(rotated, saturation, lightness).map(toHex).join("")}`;
};

/** Recolors the light blue Dev artwork to orange by rotating the hue of every #rrggbb color. */
export const orangeFromBlueSvg = (svg: string): string =>
  svg.replace(/#[0-9a-f]{6}\b/gi, (hex) => rotateHexHue(hex, BLUE_TO_ORANGE_DEGREES));
