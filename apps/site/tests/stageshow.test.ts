import { describe, expect, test } from "bun:test";

import { workedSeconds, WORKED_SECONDS } from "../src/components/demo/WorkProgress.tsx";
import { DIFF_LINES, tokenize } from "../src/lib/demo/content.ts";
import { fitStage } from "../src/lib/stageshow/fit.ts";
import { diffSpan } from "../src/lib/stageshow/motion/Roll.tsx";
import { arcPoint } from "../src/lib/stageshow/runner.ts";

const SIZES = { compact: { height: 520, width: 358 }, wide: { height: 560, width: 1120 } } as const;

describe("fitStage", () => {
  test("keeps scale 1 and fills the box when the box is larger than the minimum", () => {
    expect(fitStage({ height: 700, width: 1200 }, SIZES, 640)).toEqual({
      height: 700,
      layout: "wide",
      scale: 1,
      width: 1200,
    });
  });

  test("scales down by the tighter axis and still fills the box", () => {
    const frame = fitStage({ height: 280, width: 1200 }, SIZES, 640);
    expect(frame.scale).toBe(0.5);
    expect(frame.width * frame.scale).toBe(1200);
    expect(frame.height * frame.scale).toBe(280);
  });

  test("switches to the compact layout below the breakpoint", () => {
    expect(fitStage({ height: 560, width: 358 }, SIZES, 640).layout).toBe("compact");
  });

  test("returns the minimum size before the box is measured", () => {
    expect(fitStage({ height: 0, width: 0 }, SIZES, 640)).toEqual({
      ...SIZES.compact,
      layout: "compact",
      scale: 1,
    });
  });
});

describe("motion helpers", () => {
  test("rolls only the changed digits of a count", () => {
    expect(diffSpan("2 of 3", "3 of 3")).toEqual({ head: 0, numeric: true, tail: 5 });
  });

  test("widens a text change to whole words", () => {
    const span = diffSpan("Running", "Ready");
    expect(span.numeric).toBe(false);
    expect(span.head).toBe(0);
  });

  test("bends the cursor path off the straight line but lands on both ends", () => {
    const from = { x: 0, y: 0 };
    const to = { x: 400, y: 0 };
    expect(arcPoint(from, to, 0)).toEqual(from);
    expect(arcPoint(from, to, 1)).toEqual(to);
    expect(Math.abs(arcPoint(from, to, 0.5).y)).toBeGreaterThan(0);
  });

  test("counts the worked timer up but never past the final value while running", () => {
    expect(workedSeconds(0)).toBe(0);
    expect(workedSeconds(1)).toBeGreaterThan(0);
    expect(workedSeconds(600)).toBe(WORKED_SECONDS - 1);
  });

  test("tokenizes every diff line without losing characters", () => {
    for (const line of DIFF_LINES) {
      expect(
        tokenize(line)
          .map((token) => token.text)
          .join(""),
      ).toBe(line);
    }
    const kinds = tokenize('const take = Effect.fn("SyncRateLimit.take")').map(
      (token) => token.kind,
    );
    expect(kinds).toContain("keyword");
    expect(kinds).toContain("string");
    expect(kinds).toContain("type");
  });
});
