import { describe, expect, test } from "bun:test";
import { BOT_COLORS, BOT_SHAPES } from "@scuttle/shared/botAvatar";
import { renderToStaticMarkup } from "react-dom/server";
import { BotIdenticon } from "../../../src/components/ui/BotIdenticon.tsx";
import {
  BOT_COLOR_SWATCHES,
  BOT_SHAPE_GEOMETRY,
} from "../../../src/components/ui/botIdenticonShapes.ts";
import { BOT_IDLE_ROUTINES, BOT_MOODS, botIdlePersonality } from "../../../src/lib/botMood.ts";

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
    const { routine, cycleMs, blinkMs, phase } = botIdlePersonality("agent-7");
    const html = render("agent-7");

    expect(html).toContain(`data-idle="${routine}"`);
    expect(html).toContain(`--bi-cycle:${cycleMs}ms`);
    expect(html).toContain(`--bi-blink:${blinkMs}ms`);
    expect(html).toContain(`--bi-delay:${Math.round(-phase * cycleMs)}ms`);
    expect(render("agent-7")).toBe(html);
    expect(render("agent-8")).not.toBe(html);
  });
});

describe("bot identicon motion", () => {
  test("loops every busy or waiting mood with a per-bot phase", () => {
    for (const mood of ["thinking", "working", "streaming", "waiting"]) {
      expect(MOOD_CSS).toMatch(
        new RegExp(
          `\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation: bi-[a-z-]+ [^;]*var\\(--bi-phase\\) infinite;`,
        ),
      );
    }
  });

  test("keeps happy, error, and sleeping bots moving with eye motion of their own", () => {
    for (const mood of ["happy", "error", "sleeping"]) {
      expect(MOOD_CSS).toMatch(
        new RegExp(`\\[data-mood="${mood}"\\] \\.bi-figure \\{\\s*animation:[^;]*infinite`),
      );
      expect(MOOD_CSS).toMatch(
        new RegExp(`\\[data-mood="${mood}"\\] \\.bi-gaze \\{\\s*animation:[^;]*infinite`),
      );
    }
  });

  test("gives every idle routine its own seeded body and eye loop", () => {
    for (const routine of BOT_IDLE_ROUTINES) {
      for (const part of ["bi-figure", "bi-gaze"]) {
        expect(IDLE_CSS).toContain(
          `[data-mood="idle"][data-idle="${routine}"] .${part} {\n  animation: bi-`,
        );
      }
    }
    expect(
      IDLE_CSS.match(/var\(--bi-cycle\) ease-in-out var\(--bi-delay\) infinite/g),
    ).toHaveLength(BOT_IDLE_ROUTINES.length * 2);
    expect(IDLE_CSS).toContain(
      "animation: bi-blink var(--bi-blink) ease-in-out var(--bi-blink-delay) infinite",
    );
  });

  test("loads the idle routines before the hover wiggle and wink so hover wins", () => {
    expect(INDEX_CSS.indexOf("botIdenticonIdle.css")).toBeLessThan(
      INDEX_CSS.indexOf("botIdenticon.css"),
    );
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-figure');
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="idle"]:hover .bi-gaze');
  });

  test("animates only transform in every keyframe", () => {
    const keyframes = CSS.match(/@keyframes [\s\S]*?\n\}/g) ?? [];

    expect(keyframes.length).toBeGreaterThan(20);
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

    for (const part of [".bot-identicon,", ".bi-figure", ".bi-gaze", ".bi-lids"]) {
      expect(reduced).toContain(part);
    }
    expect(reduced).toContain("animation: none !important;");
    expect(reduced).not.toContain("transform");
    expect(MOOD_CSS).toContain('.bot-identicon[data-mood="waiting"] .bi-figure {\n  transform:');
    expect(IDLE_CSS).not.toContain("prefers-reduced-motion");
  });
});
