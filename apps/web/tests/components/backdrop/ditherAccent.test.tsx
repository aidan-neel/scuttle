import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { describe, expect, test } from "bun:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HALO_ACCENT, HORIZON_ACCENT } from "../../../src/components/backdrop/accents.ts";
import { DitherAccent } from "../../../src/components/backdrop/DitherAccent.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

const FIELD_ENTRY = "float field(vec2 uv, vec2 res, float t)";

describe("dither accents", () => {
  test("define the field entry point once and fade from the page canvas", () => {
    for (const accent of [HORIZON_ACCENT, HALO_ACCENT]) {
      expect(accent.field.split(FIELD_ENTRY)).toHaveLength(2);
      expect(accent.palette[0]).toBe("--color-canvas");
      expect(accent.palette.length).toBeGreaterThanOrEqual(3);
    }
  });

  test("stay fine-grained and calm: small cells, slow motion, at most 24 fps", () => {
    for (const accent of [HORIZON_ACCENT, HALO_ACCENT]) {
      expect(accent.matrix).toStartWith("bayer");
      expect(accent.cell).toBeLessThanOrEqual(4);
      expect(accent.speed).toBeLessThanOrEqual(1);
      expect(accent.fps).toBeLessThanOrEqual(24);
    }
  });

  test("renders a hidden decorative dither shader", () => {
    resetRenderModeCache();
    const markup = renderToStaticMarkup(<DitherAccent accent={HORIZON_ACCENT} className="x" />);

    expect(markup).toContain("data-dither-accent");
    expect(markup).toContain('aria-hidden="true"');
  });

  test("renders nothing on a software renderer, like the home backdrop", async () => {
    GlobalRegistrator.register();
    try {
      resetRenderModeCache();
      const { createRoot } = await import("react-dom/client");
      Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      await act(async () => root.render(<DitherAccent accent={HALO_ACCENT} />));

      expect(container.innerHTML).toBe("");
      await act(async () => root.unmount());
    } finally {
      resetRenderModeCache();
      await GlobalRegistrator.unregister();
    }
  });
});
