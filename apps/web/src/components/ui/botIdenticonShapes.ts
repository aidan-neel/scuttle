import type { BotColor, BotShape } from "@scuttle/shared/botAvatar";

type Point = readonly [number, number];
type Segment = readonly [leave: Point, arrive: Point, end: Point];
type Outline = ReadonlyArray<Segment>;
type Lobe = readonly [x: number, y: number, radius: number];

export interface BotShapeBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BotShapeGeometry {
  readonly label: string;
  readonly path: string;
  readonly box: BotShapeBox;
  readonly eyes: Point;
}

export interface BotColorSwatch {
  readonly label: string;
  readonly body: string;
  readonly eye: string;
}

const CENTER = 50;
const AREA = 4800;
const MAX_EXTENT = 94;
const TAU = Math.PI * 2;
const FLATTEN_STEPS = 12;
const CORNER_ROUNDNESS = 0.42;
const ORIGIN: Point = [0, 0];
const STILL: Segment = [ORIGIN, ORIGIN, ORIGIN];
const UNIT_LOBE: Lobe = [0, 0, 1];

const round = (value: number): number => Math.round(value * 100) / 100;

const fmt = (value: number): string => String(round(value));

const wrap = <Item>(items: ReadonlyArray<Item>, index: number, fallback: Item): Item =>
  items[((index % items.length) + items.length) % items.length] ?? fallback;

const mix = (from: Point, to: Point, t: number): Point => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
];

const polar = (radius: number, turn: number): Point => {
  const angle = (turn - 0.25) * TAU;

  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
};

const ring = (count: number): ReadonlyArray<Point> =>
  Array.from({ length: count }, (_, index) => polar(1, index / count));

const box = (width: number, height: number): ReadonlyArray<Point> => [
  [-width, -height],
  [width, -height],
  [width, height],
  [-width, height],
];

const toward = (from: Point, to: Point, distance: number): Point =>
  mix(from, to, distance / Math.hypot(to[0] - from[0], to[1] - from[1]));

const plump = (
  vertices: ReadonlyArray<Point>,
  reach: number,
  bow: number,
): ReadonlyArray<Point> => {
  const sides = vertices.map((vertex, index): Point => {
    const next = wrap(vertices, index + 1, ORIGIN);
    const [middleX, middleY] = mix(vertex, next, 0.5);
    const length = Math.hypot(next[0] - vertex[0], next[1] - vertex[1]);

    return [
      middleX + ((next[1] - vertex[1]) / length) * bow,
      middleY - ((next[0] - vertex[0]) / length) * bow,
    ];
  });

  return vertices.flatMap((vertex, index) => {
    const before = wrap(sides, index - 1, ORIGIN);
    const after = wrap(sides, index, ORIGIN);
    const enter = toward(vertex, before, reach);
    const exit = toward(vertex, after, reach);

    return [
      toward(vertex, before, reach * 2),
      enter,
      mix(vertex, mix(enter, exit, 0.5), CORNER_ROUNDNESS),
      exit,
      toward(vertex, after, reach * 2),
    ];
  });
};

const capsule = (stretch: number): ReadonlyArray<Point> =>
  ring(12).map(([x, y]) => [x + Math.sign(Math.round(x * 2)) * stretch, y]);

const star = (tips: number, valley: number, spread: number): ReadonlyArray<Point> =>
  Array.from({ length: tips }).flatMap((_, index) => {
    const turn = index / tips;

    return [polar(1, turn - spread), polar(1, turn + spread), polar(valley, turn + 0.5 / tips)];
  });

const bloom = (count: number, radius: number): ReadonlyArray<Lobe> =>
  ring(count).map(([x, y]) => [x, y, radius]);

const spline = (controls: ReadonlyArray<Point>): Outline =>
  controls.map((control, index) => {
    const next = wrap(controls, index + 1, ORIGIN);
    const arrive = mix(control, next, 2 / 3);
    const knot = mix(arrive, mix(next, wrap(controls, index + 2, ORIGIN), 1 / 3), 0.5);

    return [mix(control, next, 1 / 3), arrive, knot];
  });

const arc = ([cx, cy]: Point, radius: number, from: number, to: number): Outline => {
  const pieces = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2)));
  const step = (to - from) / pieces;
  const handle = (4 / 3) * Math.tan(step / 4) * radius;
  const on = (angle: number): Point => [
    cx + Math.cos(angle) * radius,
    cy + Math.sin(angle) * radius,
  ];
  const along = ([x, y]: Point, angle: number, distance: number): Point => [
    x - Math.sin(angle) * distance,
    y + Math.cos(angle) * distance,
  ];

  return Array.from({ length: pieces }, (_, index) => {
    const start = from + step * index;
    const end = on(start + step);

    return [along(on(start), start, handle), along(end, start + step, -handle), end];
  });
};

const heading = (from: Point, to: Point) => Math.atan2(to[1] - from[1], to[0] - from[0]);

const sweep = (from: number, to: number, direction: 1 | -1) =>
  from + direction * (((((to - from) * direction) % TAU) + TAU) % TAU);

const notch = ([ax, ay, ar]: Lobe, [bx, by, br]: Lobe, fillet: number): Point => {
  const reach = ar + fillet;
  const distance = Math.hypot(bx - ax, by - ay);
  const ahead = (reach ** 2 - (br + fillet) ** 2 + distance ** 2) / (2 * distance);
  const out = Math.sqrt(reach ** 2 - ahead ** 2);
  const ux = (bx - ax) / distance;
  const uy = (by - ay) / distance;

  return [ax + ux * ahead + uy * out, ay + uy * ahead - ux * out];
};

const scallop = (lobes: ReadonlyArray<Lobe>, fillet: number): Outline => {
  const notches = lobes.map((lobe, index) =>
    notch(lobe, wrap(lobes, index + 1, UNIT_LOBE), fillet),
  );

  return lobes.flatMap(([x, y, radius], index) => {
    const center: Point = [x, y];
    const [nextX, nextY] = wrap(lobes, index + 1, UNIT_LOBE);
    const exit = wrap(notches, index, ORIGIN);
    const entry = heading(center, wrap(notches, index - 1, ORIGIN));
    const turnIn = heading(exit, center);

    return [
      ...arc(center, radius, entry, sweep(entry, heading(center, exit), 1)),
      ...arc(exit, fillet, turnIn, sweep(turnIn, heading(exit, [nextX, nextY]), -1)),
    ];
  });
};

const transform = (outline: Outline, move: (point: Point) => Point): Outline =>
  outline.map(([leave, arrive, end]) => [move(leave), move(arrive), move(end)]);

const flatten = (outline: Outline): ReadonlyArray<Point> =>
  outline.flatMap(([leave, arrive, end], index) => {
    const start = wrap(outline, index - 1, STILL)[2];

    return Array.from({ length: FLATTEN_STEPS }, (_, step) => {
      const t = (step + 1) / FLATTEN_STEPS;
      const hull = [mix(start, leave, t), mix(leave, arrive, t), mix(arrive, end, t)] as const;

      return mix(mix(hull[0], hull[1], t), mix(hull[1], hull[2], t), t);
    });
  });

const measure = (polygon: ReadonlyArray<Point>) => {
  const sums = polygon.reduce(
    (total, [x, y], index) => {
      const [nextX, nextY] = wrap(polygon, index + 1, ORIGIN);
      const cross = x * nextY - nextX * y;

      return {
        area: total.area + cross / 2,
        x: total.x + (x + nextX) * cross,
        y: total.y + (y + nextY) * cross,
      };
    },
    { area: 0, x: 0, y: 0 },
  );
  const xs = polygon.map(([x]) => x);
  const ys = polygon.map(([, y]) => y);
  const low: Point = [Math.min(...xs), Math.min(...ys)];
  const high: Point = [Math.max(...xs), Math.max(...ys)];
  const centroid: Point = [sums.x / (6 * sums.area), sums.y / (6 * sums.area)];

  return {
    area: Math.abs(sums.area),
    extent: Math.max(high[0] - low[0], high[1] - low[1]),
    anchor: mix(centroid, mix(low, high, 0.5), 0.5),
  };
};

const boxOf = (points: ReadonlyArray<Point>): BotShapeBox => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);

  return {
    x: round(x),
    y: round(y),
    width: round(Math.max(...xs) - x),
    height: round(Math.max(...ys) - y),
  };
};

const settle = (outline: Outline, tilt: number): Pick<BotShapeGeometry, "path" | "box"> => {
  const radians = (tilt * Math.PI) / 180;
  const turned = transform(outline, ([x, y]) => [
    x * Math.cos(radians) - y * Math.sin(radians),
    x * Math.sin(radians) + y * Math.cos(radians),
  ]);
  const { area, extent, anchor } = measure(flatten(turned));
  const scale = Math.min(Math.sqrt(AREA / area), MAX_EXTENT / extent);
  const placed = transform(turned, ([x, y]) => [
    CENTER + (x - anchor[0]) * scale,
    CENTER + (y - anchor[1]) * scale,
  ]);
  const [startX, startY] = wrap(placed, -1, STILL)[2];
  const curves = placed.map((segment) => `C${segment.flat().map(fmt).join(" ")}`);

  return { path: `M${fmt(startX)} ${fmt(startY)}${curves.join("")}Z`, box: boxOf(flatten(placed)) };
};

const CLOUD_LOBES: ReadonlyArray<Lobe> = [
  [-27, 5, 16],
  [-11, -9, 22],
  [14, -5, 19],
  [29, 8, 15],
  [11, 15, 17],
  [-11, 15, 18],
];

const HEART_CONTROLS: ReadonlyArray<Point> = [
  [0, -10],
  [0, -10],
  [12, -30],
  [32, -32],
  [44, -14],
  [38, 6],
  [24, 24],
  [5, 42],
  [-5, 42],
  [-24, 24],
  [-38, 6],
  [-44, -14],
  [-32, -32],
  [-12, -30],
];

const DROP_CONTROLS: ReadonlyArray<Point> = [
  [-5, -44],
  [5, -44],
  [22, -20],
  [36, 8],
  [26, 36],
  [0, 45],
  [-26, 36],
  [-36, 8],
  [-22, -20],
];

const HOUSE_VERTICES: ReadonlyArray<Point> = [
  [0, -1.08],
  [1, -0.28],
  [0.84, 0.94],
  [-0.84, 0.94],
  [-1, -0.28],
];

const DELTA_VERTICES: ReadonlyArray<Point> = [
  [-0.82, -1],
  [1.08, 0],
  [-0.82, 1],
];

export const BOT_SHAPE_GEOMETRY: Readonly<Record<BotShape, BotShapeGeometry>> = {
  orb: { label: "Orb", ...settle(arc(ORIGIN, 1, 0, TAU), 0), eyes: [56, 44] },
  cloud: { label: "Cloud", ...settle(scallop(CLOUD_LOBES, 2.5), -6), eyes: [52, 46] },
  pebble: {
    label: "Pebble",
    ...settle(spline(plump(box(1, 1), 0.4, 0.04)), -13),
    eyes: [55, 46],
  },
  sparkle: { label: "Sparkle", ...settle(spline(star(4, 0.47, 0.035)), 12), eyes: [52, 48] },
  clover: { label: "Clover", ...settle(scallop(bloom(4, 1.02), 0.14), 20), eyes: [54, 47] },
  heart: { label: "Heart", ...settle(spline(HEART_CONTROLS), -12), eyes: [54, 50] },
  puff: { label: "Puff", ...settle(scallop(bloom(8, 0.55), 0.07), 9), eyes: [54, 46] },
  drop: { label: "Drop", ...settle(spline(DROP_CONTROLS), -16), eyes: [55, 57] },
  bean: { label: "Bean", ...settle(spline(capsule(0.62)), -10), eyes: [57, 46] },
  delta: {
    label: "Delta",
    ...settle(spline(plump(DELTA_VERTICES, 0.42, 0.16)), 7),
    eyes: [47, 48],
  },
  house: {
    label: "House",
    ...settle(spline(plump(HOUSE_VERTICES, 0.3, 0.04)), 8),
    eyes: [53, 52],
  },
  burst: { label: "Burst", ...settle(spline(star(6, 0.58, 0.035)), 10), eyes: [53, 48] },
  hex: { label: "Hex", ...settle(spline(plump(ring(6), 0.2, 0.02)), 22), eyes: [54, 47] },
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
