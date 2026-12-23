import { describe, expect, test } from "bun:test";
import { dockFrame } from "../../../../src/components/thread/crew/railDock.ts";

const DOCKED = 384;
const frames = Array.from({ length: 101 }, (_, i) => i / 100);

describe("docked rail slide", () => {
  test("starts an opening rail with the panel's edge where it was", () => {
    // Layout already gave the rail its width, so the margin hands all of it back.
    expect(dockFrame({ open: true, docked: DOCKED }, 0)).toEqual({ gap: 0, margin: -DOCKED });
  });

  test("starts a closing rail with the panel's edge where it was", () => {
    // Layout already gave the panel its width back, so the margin holds the rail's place.
    expect(dockFrame({ open: false, docked: DOCKED }, 1)).toEqual({ gap: DOCKED, margin: DOCKED });
  });

  test("ends either way with no margin left over", () => {
    expect(dockFrame({ open: true, docked: DOCKED }, 1).margin).toBe(0);
    expect(dockFrame({ open: false, docked: DOCKED }, 0).margin).toBe(0);
  });

  test("keeps the edge against the rail at every frame, opening or closing", () => {
    for (const shown of frames) {
      const opening = dockFrame({ open: true, docked: DOCKED }, shown);
      const closing = dockFrame({ open: false, docked: DOCKED }, shown);

      expect(opening.gap).toBeCloseTo(DOCKED * shown);
      expect(closing.gap).toBeCloseTo(opening.gap);
      expect(opening.margin + DOCKED).toBeCloseTo(closing.margin);
    }
  });

  test("leaves the panel alone beside a floating rail", () => {
    for (const shown of frames) {
      expect(dockFrame({ open: true, docked: 0 }, shown)).toEqual({ gap: 0, margin: 0 });
    }
  });
});
