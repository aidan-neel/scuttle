import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ACCENT_STRENGTH,
  BACKDROP_EDGE_FEATHER,
  BACKDROP_STRENGTH,
  BACKDROP_TOP_FEATHER,
  COMPOSER_SCRIM,
} from "../../../src/components/backdrop/blend.ts";
import { HALO_ACCENT } from "../../../src/components/backdrop/accents.ts";
import { DitherAccent } from "../../../src/components/backdrop/DitherAccent.tsx";
import { GlyphBackdrop } from "../../../src/components/backdrop/GlyphBackdrop.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

const PREVIOUS = { dither: 0.3 * 0.85, glyph: 0.85, scrim: 0.6 };

const alphas = (gradient: string) =>
  [...gradient.matchAll(/rgb\(0 0 0 \/ ([\d.]+)\)|#000/g)].map((match) =>
    match[1] === undefined ? 1 : Number(match[1]),
  );

describe("backdrop blending", () => {
  test("glyph and dither backdrops sit at least a third softer than before at rest", () => {
    const rest = 0.9;

    expect(BACKDROP_STRENGTH.glyph * rest).toBeLessThanOrEqual(PREVIOUS.glyph * 0.65);
    expect(BACKDROP_STRENGTH.dither * rest).toBeLessThanOrEqual(PREVIOUS.dither * 0.65);
    expect(BACKDROP_STRENGTH.dither).toBeGreaterThan(0.1);
    expect(COMPOSER_SCRIM.strength).toBeGreaterThan(PREVIOUS.scrim);
  });

  test("feathers fade toward the canvas without ever cutting to nothing", () => {
    for (const gradient of [BACKDROP_TOP_FEATHER, BACKDROP_EDGE_FEATHER]) {
      const stops = alphas(gradient);

      expect(Math.min(...stops)).toBeGreaterThan(0);
      expect(Math.max(...stops)).toBe(1);
    }
    expect(alphas(BACKDROP_TOP_FEATHER)[0]).toBeLessThan(0.5);
  });

  test("the Home route masks its backdrop with both feathers", () => {
    const home = readFileSync(new URL("../../../src/routes/index.tsx", import.meta.url), "utf8");

    expect(home).toContain("maskImage: BACKDROP_TOP_FEATHER");
    expect(home).toContain("maskImage: BACKDROP_EDGE_FEATHER");
  });

  test("the glyph backdrop renders at the strength of its mode", () => {
    const markup = renderToStaticMarkup(<GlyphBackdrop />);
    const mode = markup.match(/data-backdrop-mode="(glyph|dither)"/)?.[1];

    expect(mode === "glyph" || mode === "dither").toBe(true);
    if (mode === "glyph" || mode === "dither") {
      expect(markup).toContain(`opacity:${BACKDROP_STRENGTH[mode]}`);
    }
  });

  test("dither accents multiply their caller's opacity by the accent strength", () => {
    resetRenderModeCache();
    const markup = renderToStaticMarkup(
      <DitherAccent accent={HALO_ACCENT} className="opacity-80" />,
    );

    expect(ACCENT_STRENGTH).toBeLessThan(0.7);
    expect(markup).toContain(`filter:opacity(${ACCENT_STRENGTH})`);
    expect(markup).toContain("opacity-80");
  });
});
