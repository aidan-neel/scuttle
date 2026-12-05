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

const gazeMarkup = (html: string) => html.slice(html.indexOf('class="bi-gaze"'));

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

  test("exposes a label as an image role and marks lively previews", () => {
    const html = renderToStaticMarkup(
      <BotIdenticon
        avatar={{ shape: "orb", color: "white" }}
        size="hero"
        lively
        label="White orb bot"
      />,
    );

    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="White orb bot"');
    expect(html).toContain('data-lively=""');
    expect(html).not.toContain("aria-hidden");
  });
});

describe("bot identicon motion", () => {
  test("animates every non-idle mood and the idle hover", () => {
    for (const mood of BOT_MOODS.filter((candidate) => candidate !== "idle")) {
      expect(CSS).toMatch(
        new RegExp(`\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation: bi-`),
      );
    }
    expect(CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-figure');
    expect(CSS).toContain('.bot-identicon[data-mood="idle"][data-wiggling] .bi-figure');
  });

  test("keeps idle rows still unless the identicon is a lively preview", () => {
    const idleLoops = CSS.match(/\[data-mood="idle"\][^{]*\{\s*animation: [^;]*infinite/g) ?? [];

    expect(idleLoops).toEqual([
      '[data-mood="idle"] .bi-gaze {\n  animation: bi-blink 5.2s ease-in-out infinite',
    ]);
    expect(CSS).toContain('.bot-identicon[data-lively][data-mood="idle"] .bi-gaze');
  });

  test("animates only transform in every keyframe", () => {
    const keyframes = CSS.match(/@keyframes [\s\S]*?\n\}/g) ?? [];

    expect(keyframes.length).toBeGreaterThan(10);
    for (const block of keyframes) {
      const properties = block.match(/^\s+([a-z-]+):/gm)?.map((line) => line.trim()) ?? [];
      expect(properties.every((property) => property === "transform:")).toBe(true);
    }
  });

  test("stops ambient loops on software rendering but keeps lively previews", () => {
    expect(CSS).toContain(
      'html[data-render="software"] .bot-identicon:not([data-lively]) :is(.bi-figure, .bi-gaze)',
    );
  });

  test("turns every animation off under reduced motion", () => {
    const reduced = CSS.slice(CSS.indexOf("@media (prefers-reduced-motion: reduce)"));

    expect(reduced).toContain(".bot-identicon,");
    expect(reduced).toContain(".bot-identicon .bi-figure");
    expect(reduced).toContain(".bot-identicon .bi-gaze");
    expect(reduced).toContain("animation: none !important;");
  });
});
