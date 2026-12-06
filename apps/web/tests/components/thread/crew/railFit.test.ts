import { describe, expect, test } from "bun:test";
import { fitBesideRail } from "../../../../src/components/thread/crew/railFit.ts";

const REM = 16;
const COLUMN = 800;
const AVATAR_ROOM = 52;
const GAP = 16;
const INSET = 8;

const placed = (panels: number) => {
  const fit = fitBesideRail(panels, COLUMN, REM);
  if (fit.kind !== "beside") throw new Error(`expected the rail beside the column at ${panels}px`);
  const left = (panels - fit.column) / 2 - fit.shift;
  return { ...fit, left, right: left + fit.column, railLeft: panels - INSET - fit.rail };
};

describe("fitBesideRail", () => {
  test("at a 1440px window the full column slides left and a narrower rail fits beside it", () => {
    const fit = placed(1150);
    expect(fit.column).toBe(COLUMN);
    expect(fit.rail).toBeGreaterThanOrEqual(17 * REM);
    expect(fit.right).toBeLessThanOrEqual(fit.railLeft - GAP);
    expect(fit.left).toBeGreaterThanOrEqual(AVATAR_ROOM);
  });

  test("at a 1280px window the column narrows only as far as a 17rem rail needs", () => {
    const fit = placed(990);
    expect(fit.rail).toBe(17 * REM);
    expect(fit.column).toBe(990 - AVATAR_ROOM - GAP - INSET - 17 * REM);
    expect(fit.right).toBeLessThanOrEqual(fit.railLeft - GAP);
    expect(fit.left).toBeGreaterThanOrEqual(AVATAR_ROOM);
  });

  test("with room to spare the rail keeps its full width and the column moves no further than needed", () => {
    const fit = placed(1270);
    expect(fit.rail).toBe(22 * REM);
    expect(fit.column).toBe(COLUMN);
    expect(fit.right).toBeLessThanOrEqual(fit.railLeft - GAP);
    expect(fit.right).toBeGreaterThan(fit.railLeft - GAP - 1);
  });

  test("a column already clear of the rail does not move", () => {
    expect(placed(1700).shift).toBe(0);
  });

  test("too narrow for a readable column beside the rail, the rail floats over the conversation", () => {
    expect(fitBesideRail(700, COLUMN, REM)).toEqual({ kind: "over" });
  });
});
