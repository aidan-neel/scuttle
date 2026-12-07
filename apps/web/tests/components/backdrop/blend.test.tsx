import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ACCENT_STRENGTH,
  BACKDROP_EDGE_FEATHER,
  BACKDROP_TOP_FEATHER,
  COMPOSER_SCRIM,
  GLYPH_BACKDROP_STRENGTH,
} from "../../../src/components/backdrop/blend.ts";
import { HALO_ACCENT } from "../../../src/components/backdrop/accents.ts";
import { DitherAccent } from "../../../src/components/backdrop/DitherAccent.tsx";
import { HomeBackdrop } from "../../../src/components/backdrop/HomeBackdrop.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

const PREVIOUS = { glyph: 0.85, scrim: 0.6 };

const alphas = (gradient: string) =>
  [...gradient.matchAll(/rgb\(0 0 0 \/ ([\d.]+)\)|#000/g)].map((match) =>
    match[1] === undefined ? 1 : Number(match[1]),
  );

describe("backdrop blending", () => {
  test("glyph backdrops sit at least a third softer than before at rest", () => {
    const rest = 0.9;

    expect(GLYPH_BACKDROP_STRENGTH * rest).toBeLessThanOrEqual(PREVIOUS.glyph * 0.65);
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

  test("the Home backdrop masks glyph art with both feathers and leaves the dither to its field", () => {
    const backdrop = readFileSync(
      new URL("../../../src/components/backdrop/HomeBackdrop.tsx", import.meta.url),
      "utf8",
    );

    expect(backdrop).toContain("maskImage: BACKDROP_TOP_FEATHER");
    expect(backdrop).toContain("maskImage: BACKDROP_EDGE_FEATHER");
  });

  test("the default Home backdrop is the dither, softened and brighter while composing", () => {
    const markup = renderToStaticMarkup(<HomeBackdrop />);

    expect(markup).toContain('data-backdrop-mode="dither"');
    expect(markup).not.toContain(`opacity:${GLYPH_BACKDROP_STRENGTH}`);
    expect(markup).toContain("opacity-55");
    expect(markup).toContain("group-has-[form:focus-within]/home:opacity-70");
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
