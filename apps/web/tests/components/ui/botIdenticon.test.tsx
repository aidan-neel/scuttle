import { describe, expect, test } from "bun:test";
import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
} from "../../../src/components/ui/botIdenticonShapes.ts";
import { BOT_MOODS } from "../../../src/lib/botMood.ts";

const CSS = await Bun.file(
  new URL("../../../src/components/ui/botIdenticon.css", import.meta.url),
).text();

const channel = (hex: string, offset: number) => {
  const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const luminance = (hex: string) =>
  0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);

const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
};

const eyesMarkup = (html: string) => html.slice(html.indexOf('<g transform="translate('));

type Point = readonly [number, number];
type Curve = readonly [start: Point, leave: Point, arrive: Point, end: Point];

const FRAME_AREA = 100 * 100;
const WIDEST_EYES: ReadonlyArray<Point> = [
  [16.5, 6],
  [15, 10.5],
];

const curvesOf = (path: string): ReadonlyArray<Curve> => {
  const [startX = 0, startY = 0, ...rest] = path.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  const curves: Array<Curve> = [];
  let start: Point = [startX, startY];

  for (let index = 0; index < rest.length; index += 6) {
    const [ax = 0, ay = 0, bx = 0, by = 0, x = 0, y = 0] = rest.slice(index, index + 6);
    curves.push([start, [ax, ay], [bx, by], [x, y]]);
    start = [x, y];
  }

  return curves;
};

const outlineOf = (path: string): ReadonlyArray<Point> =>
  curvesOf(path).flatMap(([start, leave, arrive, end]) =>
    Array.from({ length: 16 }, (_, step): Point => {
      const t = (step + 1) / 16;
      const u = 1 - t;
      const blend = (axis: 0 | 1) =>
        u ** 3 * start[axis] +
        3 * u ** 2 * t * leave[axis] +
        3 * u * t ** 2 * arrive[axis] +
        t ** 3 * end[axis];

      return [blend(0), blend(1)];
    }),
  );

const edgesOf = (outline: ReadonlyArray<Point>) =>
  outline.map((point, index) => [point, outline[(index + 1) % outline.length] ?? point] as const);

const areaOf = (outline: ReadonlyArray<Point>) =>
  Math.abs(edgesOf(outline).reduce((sum, [[x, y], [nx, ny]]) => sum + (x * ny - nx * y) / 2, 0));

const contains = (outline: ReadonlyArray<Point>, [px, py]: Point) => {
  const crossings = edgesOf(outline).filter(
    ([[x, y], [nx, ny]]) => y > py !== ny > py && px < ((nx - x) * (py - y)) / (ny - y) + x,
  );

  return crossings.length % 2 === 1;
};

const turnBetween = (from: Point, corner: Point, to: Point) => {
  const before = Math.atan2(corner[1] - from[1], corner[0] - from[0]);
  const after = Math.atan2(to[1] - corner[1], to[0] - corner[0]);
  const turn = Math.abs(after - before) % (Math.PI * 2);

  return (Math.min(turn, Math.PI * 2 - turn) * 180) / Math.PI;
};

describe("bot identicon geometry", () => {
  test("draws a closed, finite path and keeps the eyes inside the frame for every shape", () => {
    expect(Object.keys(BOT_SHAPE_GEOMETRY).toSorted()).toEqual([...BOT_SHAPES].toSorted());

    for (const shape of BOT_SHAPES) {
      const { path, eyes } = BOT_SHAPE_GEOMETRY[shape];
      const numbers = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];

      expect(path).toMatch(/^M.*Z$/);
      expect(path).not.toContain("NaN");
      expect(numbers.every((value) => value >= 0 && value <= 100)).toBe(true);
      expect(eyes[0]).toBeGreaterThan(25);
      expect(eyes[0]).toBeLessThan(75);
      expect(eyes[1]).toBeGreaterThan(25);
      expect(eyes[1]).toBeLessThan(75);
    }
  });

  test("draws every silhouette as one closed run of cubic curves", () => {
    for (const shape of BOT_SHAPES) {
      expect(BOT_SHAPE_GEOMETRY[shape].path).toMatch(/^M[\d.]+ [\d.]+(C[\d. ]+)+Z$/);
    }
  });

  test("joins every curve to the next without a kink", () => {
    for (const shape of BOT_SHAPES) {
      const curves = curvesOf(BOT_SHAPE_GEOMETRY[shape].path);
      const kinks = curves.map(([, , arrive, end], index) => {
        const [, leave] = curves[(index + 1) % curves.length] ?? [end, end];
        return turnBetween(arrive, end, leave);
      });

      expect(Math.max(...kinks)).toBeLessThan(2);
    }
  });

  test("gives every shape a similar optical mass inside the frame", () => {
    for (const shape of BOT_SHAPES) {
      const outline = outlineOf(BOT_SHAPE_GEOMETRY[shape].path);
      const xs = outline.map(([x]) => x);
      const ys = outline.map(([, y]) => y);
      const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));

      expect(areaOf(outline) / FRAME_AREA).toBeGreaterThan(0.45);
      expect(areaOf(outline) / FRAME_AREA).toBeLessThan(0.49);
      expect(extent).toBeGreaterThan(74);
      expect(extent).toBeLessThan(94.5);
    }
  });

  test("keeps the widest mood eyes inside every silhouette", () => {
    for (const shape of BOT_SHAPES) {
      const { path, eyes } = BOT_SHAPE_GEOMETRY[shape];
      const outline = outlineOf(path);
      const corners = WIDEST_EYES.flatMap(([dx, dy]): ReadonlyArray<Point> => [
        [eyes[0] - dx, eyes[1] - dy],
        [eyes[0] + dx, eyes[1] - dy],
        [eyes[0] - dx, eyes[1] + dy],
        [eyes[0] + dx, eyes[1] + dy],
      ]);

      expect(corners.every((corner) => contains(outline, corner))).toBe(true);
    }
  });

  test("gives every swatch eyes with at least 4.5:1 contrast against its body", () => {
    expect(Object.keys(BOT_COLOR_SWATCHES).toSorted()).toEqual([...BOT_COLORS].toSorted());

    for (const color of BOT_COLORS) {
      const { body, eye } = BOT_COLOR_SWATCHES[color];
      expect(contrast(body, eye)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("BotIdenticon", () => {
  test("renders the chosen shape and color as inline SVG", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "heart", color: "pink" }} size="lg" />,
    );

    expect(html).toContain('data-shape="heart"');
    expect(html).toContain('data-color="pink"');
    expect(html).toContain(`d="${BOT_SHAPE_GEOMETRY.heart.path}"`);
    expect(html).toContain(`fill="${BOT_COLOR_SWATCHES.pink.body}"`);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain("<img");
  });

  test("draws a borderless body for every colour, including white", () => {
    for (const color of BOT_COLORS) {
      const html = renderToStaticMarkup(
        <BotIdenticon avatar={{ shape: "orb", color }} size="md" />,
      );
      const body = html.match(/<path class="bi-body"[^>]*>/)?.[0] ?? "";

      expect(body).not.toContain("stroke");
    }
  });

  test("sizes crew row faces at 20px and rail faces at 22px", () => {
    const at = (size: "row" | "rail") =>
      renderToStaticMarkup(<BotIdenticon avatar={{ shape: "orb", color: "blue" }} size={size} />);

    expect(at("row")).toContain("size-5");
    expect(at("rail")).toContain("size-[1.375rem]");
  });

  test("draws a distinct static eye expression for every mood", () => {
    const expressions = BOT_MOODS.map((mood) => {
      const html = renderToStaticMarkup(
        <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="xl" mood={mood} />,
      );
      expect(html).toContain(`data-mood="${mood}"`);
      return eyesMarkup(html);
    });

    expect(new Set(expressions).size).toBe(BOT_MOODS.length);
  });

  test("exposes a label as an image role", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "orb", color: "white" }} size="hero" label="White orb bot" />,
    );

    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="White orb bot"');
    expect(html).not.toContain("aria-hidden");
  });
});

describe("bot identicon poses", () => {
  test("never animates or transitions a face", () => {
    expect(CSS).not.toMatch(/@keyframes|animation|transition/);
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="md" mood="working" />,
    );
    expect(html).not.toMatch(/data-(beat|idle|wiggling|swapped)|--bi-phase/);
  });

  test("draws no ring: a white bot shifts its fill on light themes instead", () => {
    expect(CSS).not.toMatch(/\.bi-body \{[^}]*stroke/);
    expect(CSS).toContain(
      'html[data-appearance="light"] .bot-identicon[data-color="white"] .bi-body {\n  fill: #dedcd4;',
    );
  });

  test("holds a still pose for waiting, sleeping, error and offline", () => {
    expect(CSS).toContain('.bot-identicon[data-mood="waiting"] .bi-figure {\n  transform:');
    expect(CSS).toContain('.bot-identicon[data-mood="sleeping"] .bi-figure {\n  transform:');
    expect(CSS).toContain(
      '.bot-identicon[data-mood="error"] .bi-figure {\n  transform: rotate(5deg);',
    );
    expect(CSS).toContain(
      '.bot-identicon[data-mood="offline"] .bi-figure {\n  filter: grayscale(1);\n  opacity: 0.45;',
    );
  });
});
