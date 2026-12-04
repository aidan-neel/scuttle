import type { BotColor, BotShape } from "@scuttle/shared/botAvatar";

type Point = readonly [number, number];

export interface BotShapeGeometry {
  readonly label: string;
  readonly path: string;
  readonly eyes: Point;
}

export interface BotColorSwatch {
  readonly label: string;
  readonly body: string;
  readonly eye: string;
}

const CENTER = 50;

const fmt = (value: number): string => String(Math.round(value * 100) / 100);

const rotate = ([x, y]: Point, degrees: number): Point => {
  const radians = (degrees * Math.PI) / 180;
  const dx = x - CENTER;
  const dy = y - CENTER;

  return [
    CENTER + dx * Math.cos(radians) - dy * Math.sin(radians),
    CENTER + dx * Math.sin(radians) + dy * Math.cos(radians),
  ];
};

const polar = (
  count: number,
  radii: ReadonlyArray<number>,
  degrees: number,
  scale: Point = [1, 1],
): ReadonlyArray<Point> =>
  Array.from({ length: count }, (_, index) => {
    const angle = ((index / count) * 360 - 90 + degrees) * (Math.PI / 180);
    const radius = radii[index % radii.length] ?? 0;

    return [
      CENTER + Math.cos(angle) * radius * scale[0],
      CENTER + Math.sin(angle) * radius * scale[1],
    ] as const;
  });

const at = (points: ReadonlyArray<Point>, index: number): Point =>
  points[(index + points.length) % points.length] ?? [CENTER, CENTER];

const smoothClosed = (points: ReadonlyArray<Point>): string => {
  const segments = points.map((_, index) => {
    const p0 = at(points, index - 1);
    const p1 = at(points, index);
    const p2 = at(points, index + 1);
    const p3 = at(points, index + 2);
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;

    return `C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  });
  const start = at(points, 0);

  return `M${fmt(start[0])} ${fmt(start[1])}${segments.join("")}Z`;
};

const towards = (from: Point, to: Point, distance: number): Point => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const t = Math.min(0.5, distance / length);

  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
};

const roundedPolygon = (points: ReadonlyArray<Point>, radius: number): string => {
  const corners = points.map((corner, index) => ({
    corner,
    enter: towards(corner, at(points, index - 1), radius),
    exit: towards(corner, at(points, index + 1), radius),
  }));
  const first = corners[0];
  if (first === undefined) return "";
  const body = corners
    .map(
      ({ corner, enter, exit }) =>
        `L${fmt(enter[0])} ${fmt(enter[1])}Q${fmt(corner[0])} ${fmt(corner[1])} ${fmt(exit[0])} ${fmt(exit[1])}`,
    )
    .join("");

  return `M${fmt(first.enter[0])} ${fmt(first.enter[1])}${body}Z`;
};

const turned = (points: ReadonlyArray<Point>, degrees: number) =>
  points.map((point) => rotate(point, degrees));

export const BOT_SHAPE_GEOMETRY: Readonly<Record<BotShape, BotShapeGeometry>> = {
  orb: {
    label: "Orb",
    path: smoothClosed(polar(8, [40], 0)),
    eyes: [56, 45],
  },
  cloud: {
    label: "Cloud",
    path: smoothClosed(polar(20, [40, 44, 40, 30], 10, [1.08, 0.9])),
    eyes: [55, 48],
  },
  pebble: {
    label: "Pebble",
    path: roundedPolygon(
      turned(
        [
          [18, 18],
          [82, 18],
          [82, 82],
          [18, 82],
        ],
        14,
      ),
      17,
    ),
    eyes: [55, 47],
  },
  sparkle: {
    label: "Sparkle",
    path: smoothClosed(polar(8, [47, 21], 14)),
    eyes: [52, 48],
  },
  clover: {
    label: "Clover",
    path: smoothClosed(polar(16, [40, 44, 40, 25], 12)),
    eyes: [55, 47],
  },
  heart: {
    label: "Heart",
    path: smoothClosed(
      turned(
        [
          [50, 30],
          [66, 14],
          [86, 22],
          [88, 44],
          [70, 70],
          [50, 88],
          [30, 70],
          [12, 44],
          [14, 22],
          [34, 14],
        ],
        -10,
      ),
    ),
    eyes: [52, 48],
  },
  puff: {
    label: "Puff",
    path: smoothClosed(polar(16, [44, 37], 0)),
    eyes: [55, 47],
  },
  drop: {
    label: "Drop",
    path: smoothClosed(
      turned(
        [
          [50, 8],
          [66, 30],
          [80, 54],
          [74, 80],
          [50, 90],
          [26, 80],
          [20, 54],
          [34, 30],
        ],
        12,
      ),
    ),
    eyes: [54, 58],
  },
  bean: {
    label: "Bean",
    path: roundedPolygon(
      turned(
        [
          [10, 24],
          [90, 24],
          [90, 76],
          [10, 76],
        ],
        -9,
      ),
      26,
    ),
    eyes: [57, 47],
  },
  delta: {
    label: "Delta",
    path: roundedPolygon(
      [
        [16, 14],
        [90, 50],
        [18, 88],
      ],
      16,
    ),
    eyes: [44, 50],
  },
  house: {
    label: "House",
    path: roundedPolygon(
      turned(
        [
          [50, 10],
          [88, 38],
          [82, 88],
          [18, 88],
          [12, 38],
        ],
        8,
      ),
      13,
    ),
    eyes: [54, 56],
  },
  burst: {
    label: "Burst",
    path: smoothClosed(polar(12, [47, 31], 8)),
    eyes: [53, 49],
  },
  hex: {
    label: "Hex",
    path: roundedPolygon(polar(6, [44], 14), 13),
    eyes: [55, 49],
  },
};

export const BOT_COLOR_SWATCHES: Readonly<Record<BotColor, BotColorSwatch>> = {
  white: { label: "White", body: "#f6f5f1", eye: "#25232b" },
  brown: { label: "Brown", body: "#b6783f", eye: "#1c0d02" },
  red: { label: "Red", body: "#f43f4e", eye: "#2e030b" },
  orange: { label: "Orange", body: "#fb6d24", eye: "#3b1402" },
  amber: { label: "Amber", body: "#f9a21c", eye: "#3a2002" },
  yellow: { label: "Yellow", body: "#fdd22e", eye: "#3a2c02" },
  green: { label: "Green", body: "#22c36d", eye: "#05301a" },
  teal: { label: "Teal", body: "#15b9a7", eye: "#032e2a" },
  blue: { label: "Blue", body: "#2f8cff", eye: "#06204a" },
  violet: { label: "Violet", body: "#9b6cff", eye: "#1f0d4a" },
  pink: { label: "Pink", body: "#f8529f", eye: "#3f0622" },
  gray: { label: "Gray", body: "#8e8e96", eye: "#17171b" },
};
