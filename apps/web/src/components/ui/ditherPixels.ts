import type { BotColor } from "@scuttle/shared/botAvatar";

/** Scuttle's tilted rounded-square mark on its 120-unit grid. */
export const MARK_PATH =
  "M27.096 33.24Q32.028 13.452 51.828 18.384L86.76 27.096Q106.548 32.028 101.616 51.828L92.904 86.76Q87.972 106.548 68.172 101.616L33.24 92.904Q13.452 87.972 18.384 68.172Z";

export interface DitherPalette {
  readonly label: string;
  readonly stops: readonly [string, string, string, string];
  readonly accent: string;
}

export const BOT_DITHER_PALETTES: Readonly<Record<BotColor, DitherPalette>> = {
  red: { label: "Coral", stops: ["#8f2b17", "#d9532f", "#f58c66", "#ffd0ba"], accent: "#f58f6c" },
  orange: {
    label: "Orange",
    stops: ["#96380b", "#df651c", "#f7974a", "#ffd4a8"],
    accent: "#f59b52",
  },
  amber: { label: "Amber", stops: ["#8a4b07", "#d08a14", "#f2b632", "#ffe39a"], accent: "#f0bb48" },
  yellow: {
    label: "Yellow",
    stops: ["#7d5e06", "#c49b10", "#ecc838", "#fff0a6"],
    accent: "#ecc846",
  },
  green: { label: "Green", stops: ["#0f5a3c", "#1f9160", "#4cbf86", "#a5e8c4"], accent: "#5ccb95" },
  teal: { label: "Teal", stops: ["#0b5560", "#168a99", "#45bccb", "#a6ecf2"], accent: "#57c3d0" },
  blue: { label: "Blue", stops: ["#2038b8", "#3d63f5", "#6f90ff", "#b6c6ff"], accent: "#7f9cff" },
  violet: {
    label: "Violet",
    stops: ["#4724a8", "#7444e6", "#9f78ff", "#d4c2ff"],
    accent: "#a482ff",
  },
  pink: { label: "Rose", stops: ["#8a1f4f", "#cf3f7c", "#f07fab", "#ffcade"], accent: "#f086ae" },
  brown: { label: "Umber", stops: ["#5c3720", "#965d37", "#c48a5e", "#ebd0b5"], accent: "#c79166" },
  white: { label: "Pearl", stops: ["#6b6b6b", "#a8a8a8", "#dcdcdc", "#ffffff"], accent: "#e2e2e2" },
  gray: { label: "Stone", stops: ["#4a4a4a", "#858585", "#bdbdbd", "#f1f1f1"], accent: "#c8c8c8" },
};

/** A motif in an agent's colour, one step deeper in light themes so it holds against the disc. */
export const motifInk = (color: BotColor): string => {
  const { stops, accent } = BOT_DITHER_PALETTES[color];
  return `light-dark(${stops[1]}, ${accent})`;
};

/** The 8 curated avatar colours shown in the compact redesign picker. */
export const PICKER_BOT_COLORS: ReadonlyArray<BotColor> = [
  "red",
  "amber",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
  "gray",
];

const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((value) => (value + 0.5) / 16));

type Field = (x: number, y: number) => number;

export const ditherLevel = (x: number, y: number, level: number): number => {
  const threshold = BAYER_4[((y % 4) + 4) % 4]?.[((x % 4) + 4) % 4] ?? 0.5;
  return Math.max(0, Math.floor(level + threshold));
};

export const litFromAbove: Field = (x, y) => {
  const fall = 1 - y * 0.95;
  const highlight = Math.max(0, 1 - Math.hypot(x - 0.3, y - 0.18) * 1.7) * 0.4;
  return Math.min(1, fall * 0.8 + highlight);
};

const swells: Field = (x, y) => {
  const wave = Math.sin((x * 1.1 + y * 0.7) * Math.PI * 1.35 - 0.4);
  const counter = Math.cos((x * 0.6 - y * 1.2) * Math.PI * 1.1);
  return Math.min(1, Math.max(0, 0.48 + wave * 0.34 + counter * 0.2));
};

const ditherCache = new Map<string, string>();

/** Renders an ordered Bayer 4×4 dither as a cached SVG data URI (SSR + browser safe). */
function ditherSvgUri(
  cells: number,
  stops: readonly [string, string, string, string],
  fieldName: "lit" | "swells",
): string {
  const key = `${fieldName}:${cells}:${stops.join(",")}`;
  const cached = ditherCache.get(key);
  if (cached !== undefined) return cached;

  const field = fieldName === "lit" ? litFromAbove : swells;
  const groups = new Map<string, string[]>();
  for (let y = 0; y < cells; y++) {
    let runColor: string | null = null;
    let runStart = 0;
    for (let x = 0; x <= cells; x++) {
      let color: string | null = null;
      if (x < cells) {
        const level = field((x + 0.5) / cells, (y + 0.5) / cells) * (stops.length - 1);
        const threshold = BAYER_4[y % 4]?.[x % 4] ?? 0.5;
        const index = Math.min(stops.length - 1, Math.max(0, Math.floor(level + threshold)));
        color = stops[index] ?? null;
      }
      if (color !== runColor) {
        if (runColor !== null) {
          let list = groups.get(runColor);
          if (list === undefined) {
            list = [];
            groups.set(runColor, list);
          }
          list.push(`M${runStart} ${y}h${x - runStart}v1h-${x - runStart}z`);
        }
        runColor = color;
        runStart = x;
      }
    }
  }

  let body = "";
  for (const [fill, paths] of groups) {
    body += `<path fill="${fill}" d="${paths.join("")}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cells} ${cells}" shape-rendering="crispEdges">${body}</svg>`;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  ditherCache.set(key, uri);
  return uri;
}

export const botDitherUri = (color: BotColor, cells: 20 | 30 = 20): string =>
  ditherSvgUri(cells, BOT_DITHER_PALETTES[color].stops, "lit");

export const personDitherUri = (): string =>
  ditherSvgUri(20, ["#8d1f3f", "#e0455a", "#fb8a5a", "#ffd27a"], "swells");

export const MOTIFS = {
  ring: [
    "...#####...",
    "..#######..",
    ".###...###.",
    "###.....###",
    "##.......##",
    "##.......##",
    "##.......##",
    "###.....###",
    ".###...###.",
    "..#######..",
    "...#####...",
  ],
  blocks: [
    "###.###.###",
    "###.###.###",
    "###.###.###",
    "...........",
    "###.###.###",
    "###.###.###",
    "###.###.###",
    "...........",
    "###.###.###",
    "###.###.###",
    "###.###.###",
  ],
  diamond: [
    ".....#.....",
    "....###....",
    "...#####...",
    "..###.###..",
    ".###...###.",
    "###.....###",
    ".###...###.",
    "..###.###..",
    "...#####...",
    "....###....",
    ".....#.....",
  ],
  frame: [
    "####...####",
    "####...####",
    "##.......##",
    "##.......##",
    "....###....",
    "....###....",
    "....###....",
    "##.......##",
    "##.......##",
    "####...####",
    "####...####",
  ],
} as const;

export type WorkerMotif = keyof typeof MOTIFS;
