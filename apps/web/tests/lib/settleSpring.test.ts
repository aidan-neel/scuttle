import { describe, expect, test } from "bun:test";
import { cubicBezier, type Transition, spring as springGenerator } from "motion/react";
import { cardTravel, settleSpring, spring } from "../../src/lib/motion.ts";

const FRAME_MS = 1000 / 60;
const MAX_FRAME_STEP_PX = 33;
/** Two of a card's frames can paint between two samples, and together they stay under 40px. */
const MAX_CARD_STEP_PX = 20;

/** Samples Motion's own spring once per 60Hz frame and returns where it is after each one. */
const trace = (from: number, to: number, transition: Transition, velocity = 0) => {
  const generator = springGenerator({ ...transition, keyframes: [from, to], velocity });
  const positions = [from];
  for (let ms = FRAME_MS; ms < 2_000; ms += FRAME_MS) {
    const state = generator.next(ms);
    positions.push(state.value);
    if (state.done) break;
  }
  return positions;
};

/** Samples a card's tween once per 60Hz frame. */
const travel = (from: number, to: number) => {
  const { duration, ease } = cardTravel(to - from);
  const curve = cubicBezier(...ease);
  const positions = [from];
  for (let ms = FRAME_MS; positions.at(-1) !== to; ms += FRAME_MS) {
    const progress = Math.min(1, ms / (duration * 1000));
    positions.push(progress === 1 ? to : from + (to - from) * curve(progress));
  }
  return positions;
};

const steps = (positions: ReadonlyArray<number>) =>
  positions.slice(1).map((value, index) => Math.abs(value - (positions[index] ?? value)));

describe("settleSpring", () => {
  test("keeps a short height change as snappy as small rows", () => {
    expect(settleSpring(40)).toEqual(spring.snappy);
    expect(settleSpring(-120)).toEqual(spring.snappy);
  });

  test.each([150, 250, 400, 500])(
    "never moves a %ipx height more than 33px in one frame",
    (travelPx) => {
      const moves = steps(trace(0, travelPx, settleSpring(travelPx)));

      expect(Math.max(...moves)).toBeLessThanOrEqual(MAX_FRAME_STEP_PX);
    },
  );

  test("a tall height still gets within 2% of its target in under 600ms", () => {
    const positions = trace(0, 500, settleSpring(500));
    const arrived = positions.findIndex((value) => Math.abs(500 - value) < 10);

    expect(arrived * FRAME_MS).toBeLessThan(600);
  });

  test("a run that retargets to a taller height keeps the pace of its widest gap", () => {
    const first = trace(0, 300, settleSpring(300)).slice(0, 5);
    const at = first.at(-1) ?? 0;
    const prior = first.at(-2) ?? 0;
    const velocity = ((at - prior) * 1000) / FRAME_MS;
    const travelPx = Math.max(300, 420 - at);
    const rest = trace(at, 420, settleSpring(travelPx), velocity);

    expect(Math.max(...steps([...first, ...rest.slice(1)]))).toBeLessThanOrEqual(MAX_FRAME_STEP_PX);
  });
});

describe("cardTravel", () => {
  test.each([60, 150, 333, 580])("never moves a %ipx card more than 20px in one frame", (px) => {
    expect(Math.max(...steps(travel(px, 0)))).toBeLessThanOrEqual(MAX_CARD_STEP_PX);
    expect(Math.max(...steps(travel(0, px)))).toBeLessThanOrEqual(MAX_CARD_STEP_PX);
  });

  test("a short card closes within 300ms", () => {
    expect((travel(150, 0).length - 1) * FRAME_MS).toBeLessThan(300);
  });

  test.each([60, 150, 580])(
    "a %ipx card ends on time instead of creeping its last pixels",
    (px) => {
      const moves = steps(travel(px, 0));
      const creeping = moves.slice(moves.findLastIndex((move) => move >= 1) + 1);

      expect(creeping.length).toBeLessThanOrEqual(2);
    },
  );
});
