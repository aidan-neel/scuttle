import { describe, expect, test } from "bun:test";
import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
} from "../../../src/components/ui/botIdenticonShapes.ts";
import { BOT_IDLE_BEAT_MS } from "../../../src/lib/botIdleBeats.ts";
import { BOT_IDLE_ROUTINES, BOT_MOODS, botIdlePersonality } from "../../../src/lib/botMood.ts";
import { PAUSED_ATTRIBUTE } from "../../../src/lib/botMotion.ts";

const readCss = (name: string) =>
  Bun.file(new URL(`../../../src/components/ui/${name}`, import.meta.url)).text();

const MOOD_CSS = await readCss("botIdenticon.css");
const IDLE_CSS = await readCss("botIdenticonIdle.css");
const CSS = `${IDLE_CSS}\n${MOOD_CSS}`;
const INDEX_CSS = await readCss("../../index.css");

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

const gazeMarkup = (html: string) => html.slice(html.indexOf('class="bi-gaze'));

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
      return gazeMarkup(html);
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

  test("seeds the idle routine and motion phase from the bot id", () => {
    const render = (seed: string) =>
      renderToStaticMarkup(
        <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="lg" seed={seed} />,
      );
    const { routine, phase } = botIdlePersonality("agent-7");
    const html = render("agent-7");

    expect(html).toContain(`data-idle="${routine}"`);
    expect(html).toContain(`--bi-phase:${Math.round(-phase * 1000)}ms`);
    expect(html).not.toContain("data-beat");
    expect(render("agent-7")).toBe(html);
    expect(render("agent-8")).not.toBe(html);
  });
});

describe("bot identicon motion", () => {
  test("keeps a streaming or waiting bot still while its eyes loop", () => {
    for (const mood of ["streaming", "waiting"]) {
      expect(MOOD_CSS).not.toMatch(
        new RegExp(`\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation:`),
      );
    }
    for (const mood of ["thinking", "working", "streaming", "waiting", "compacting"]) {
      expect(MOOD_CSS).toMatch(
        new RegExp(
          `\\[data-mood="${mood}"\\] \\.bi-(gaze|lids) \\{\\s*animation: bi-[a-z-]+ [^;]*infinite`,
        ),
      );
    }
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-figure');
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"][data-wiggling] .bi-figure');
  });

  test("lets a thinking or working bot only tilt its head while its eyes read, blink and squint", () => {
    const keyframes = (name: string) =>
      CSS.match(new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? "";
    for (const mood of ["thinking", "working"]) {
      const figure = MOOD_CSS.match(
        new RegExp(
          `\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation: (bi-[a-z-]+) [^;]*infinite`,
        ),
      )?.[1];
      const transforms = keyframes(figure ?? "missing").match(/transform: [^;]+/g) ?? [];

      expect(transforms.length).toBeGreaterThan(0);
      expect(transforms.every((value) => /^transform: rotate\(-?[0-4]deg\)$/.test(value))).toBe(
        true,
      );
    }
    for (const part of ["bi-gaze", "bi-lids"]) {
      const name = MOOD_CSS.match(
        new RegExp(`\\[data-mood="working"\\] \\.${part} \\{\\s*animation: (bi-[a-z-]+)`),
      )?.[1];
      expect(keyframes(name ?? "missing")).not.toMatch(/translateY|translate\([^,]+, -?[1-9]/);
    }
  });

  test("never moves a figure up or down in any keyframe it plays", () => {
    const figureKeyframes = [...CSS.matchAll(/\.bi-figure \{\s*animation: (bi-[a-z-]+)/g)].map(
      ([, name]) => name,
    );
    const blocks = new Map(
      [...CSS.matchAll(/@keyframes (bi-[a-z-]+) \{[\s\S]*?\n\}/g)].map(([block, name]) => [
        name,
        block,
      ]),
    );

    expect(figureKeyframes.length).toBeGreaterThan(5);
    for (const name of figureKeyframes) {
      expect(blocks.get(name ?? "")).not.toMatch(/translate(Y|3d)?\(/);
    }
  });

  test("draws no ring: a white bot shifts its fill on light themes instead", () => {
    expect(CSS).not.toMatch(/\.bi-body \{[^}]*stroke/);
    expect(CSS).toContain(
      'html[data-appearance="light"] .bot-identicon[data-color="white"] .bi-body {\n  fill: #dedcd4;',
    );
  });

  test("nods once when done and shudders once on an error, only when the face changes into it", () => {
    for (const [mood, name] of [
      ["happy", "bi-nod"],
      ["error", "bi-shudder"],
    ] as const) {
      expect(MOOD_CSS).toMatch(
        new RegExp(
          `\\[data-swapped\\]\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation: ${name} \\d+ms [^;]* both;`,
        ),
      );
      expect(MOOD_CSS).not.toMatch(
        new RegExp(
          `\\.bot-identicon\\[data-mood="${mood}"\\] \\.bi-(figure|gaze|lids) \\{\\s*animation:`,
        ),
      );
    }
    expect(MOOD_CSS).toContain(
      '.bot-identicon[data-mood="error"] .bi-figure {\n  transform: rotate(5deg);',
    );
  });

  test("blinks new eyes open only after the face changes mood on screen", () => {
    expect(MOOD_CSS).toContain(
      ".bot-identicon[data-swapped] .bi-eyes {\n  animation: bi-eyes-open 260ms",
    );
    const html = renderToStaticMarkup(
      <BotIdenticon avatar={{ shape: "orb", color: "blue" }} size="md" mood="working" />,
    );
    expect(html).toContain('class="bi-eyes absolute inset-0"');
    expect(html).not.toContain("data-swapped");
  });

  test("dims an offline bot to a still grey face", () => {
    const offline = MOOD_CSS.match(/\[data-mood="offline"\][^{]*\{[^}]*\}/g) ?? [];

    expect(MOOD_CSS).toContain(
      '.bot-identicon[data-mood="offline"] .bi-figure {\n  filter: grayscale(1);\n  opacity: 0.45;',
    );
    expect(offline.length).toBeGreaterThan(0);
    for (const rule of offline) {
      expect(rule).not.toContain("animation");
    }
  });

  test("never loops a resting bot: idle, sleeping, done, error or offline", () => {
    expect(IDLE_CSS).not.toContain("infinite");
    for (const mood of ["idle", "sleeping", "happy", "error", "offline"]) {
      const rules =
        MOOD_CSS.match(new RegExp(`\\[data-mood="${mood}"\\][^{]*\\{[^}]*\\}`, "g")) ?? [];
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(rule).not.toContain("infinite");
      }
    }
  });

  test("plays each idle beat once for exactly as long as the scheduler holds it", () => {
    for (const routine of BOT_IDLE_ROUTINES) {
      for (const part of ["bi-figure", "bi-gaze"]) {
        expect(IDLE_CSS).toMatch(
          new RegExp(
            `\\[data-mood="idle"\\]\\[data-beat="${routine}"\\] \\.${part} \\{\\s*animation: bi-[a-z-]+ ${BOT_IDLE_BEAT_MS[routine]}ms ease-in-out;`,
          ),
        );
      }
    }
    expect(IDLE_CSS).toContain(
      `[data-beat="blink"] .bi-lids {\n  animation: bi-double-blink ${BOT_IDLE_BEAT_MS.blink}ms ease-in-out;`,
    );
    expect(IDLE_CSS).not.toContain("data-idle");
  });

  test("pauses every bot animation while the page is hidden", () => {
    expect(MOOD_CSS).toContain(
      `:root[${PAUSED_ATTRIBUTE}] .bot-identicon :is(.bi-figure, .bi-gaze, .bi-lids) {\n  animation-play-state: paused;`,
    );
  });

  test("keeps resting identicons off the compositor", () => {
    expect(CSS).not.toContain("will-change");
  });

  test("loads the idle beats before the hover wiggle and wink so hover wins", () => {
    expect(INDEX_CSS.indexOf("botIdenticonIdle.css")).toBeLessThan(
      INDEX_CSS.indexOf("botIdenticon.css"),
    );
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-figure');
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-gaze');
  });

  test("animates only transform in every keyframe", () => {
    const keyframes = CSS.match(/@keyframes [\s\S]*?\n\}/g) ?? [];

    expect(keyframes.length).toBeGreaterThan(15);
    for (const block of keyframes) {
      const properties = block.match(/^\s+([a-z-]+):/gm)?.map((line) => line.trim()) ?? [];
      expect(properties.every((property) => property === "transform:")).toBe(true);
    }
  });

  test("never pauses identicons for software rendering", () => {
    expect(CSS).not.toContain("data-render");
  });

  test("turns every animation off under reduced motion but keeps the static mood poses", () => {
    const reduced = MOOD_CSS.slice(MOOD_CSS.indexOf("@media (prefers-reduced-motion: reduce)"));

    for (const part of [".bot-identicon,", ".bi-figure", ".bi-gaze", ".bi-lids", ".bi-eyes"]) {
      expect(reduced).toContain(part);
    }
    expect(reduced).toContain("animation: none !important;");
    expect(reduced).toContain("transition: none !important;");
    expect(reduced).not.toContain("transform");
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="waiting"] .bi-figure {\n  transform:');
    expect(IDLE_CSS).not.toContain("prefers-reduced-motion");
  });
});
