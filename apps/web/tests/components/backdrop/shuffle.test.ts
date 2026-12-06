import { describe, expect, test } from "bun:test";
import {
  drawFromBag,
  EMPTY_BAG,
  parseBag,
  shuffled,
  unitRandom,
} from "../../../src/components/backdrop/shuffle.ts";
import type { ShuffleBag } from "../../../src/components/backdrop/shuffle.ts";

const IDS: readonly [string, ...string[]] = ["a", "b", "c", "d"];

const seeded = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
};

const drawMany = (count: number, random: () => number, start: ShuffleBag = EMPTY_BAG) => {
  const ids: string[] = [];
  let bag = start;
  for (let index = 0; index < count; index += 1) {
    const draw = drawFromBag(bag, IDS, random);
    ids.push(draw.id);
    bag = draw.bag;
  }

  return ids;
};

describe("drawFromBag", () => {
  test("shows every scene once before any scene repeats", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const ids = drawMany(IDS.length * 3, seeded(seed));
      for (let cycle = 0; cycle < 3; cycle += 1) {
        const round = ids.slice(cycle * IDS.length, (cycle + 1) * IDS.length);
        expect(round.toSorted()).toEqual([...IDS]);
      }
    }
  });

  test("never shows the same scene twice in a row, even across a refill", () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const ids = drawMany(40, seeded(seed));
      for (let index = 1; index < ids.length; index += 1) {
        expect(ids[index]).not.toBe(ids[index - 1]);
      }
    }
  });

  test("avoids the last scene when a refill would start with it", () => {
    const draw = drawFromBag({ last: "d", queue: [] }, IDS, () => 0.999);

    expect(draw.id).not.toBe("d");
    expect(draw.bag.queue).toHaveLength(IDS.length - 1);
  });

  test("never puts two ids of the same group side by side, even across a refill", () => {
    const pairs: readonly [string, ...string[]] = ["a", "a~", "b", "b~", "c", "c~", "d", "d~"];
    const groupOf = (id: string) => id.replace("~", "");
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = seeded(seed);
      let bag = EMPTY_BAG;
      const ids: string[] = [];
      for (let index = 0; index < pairs.length * 4; index += 1) {
        const draw = drawFromBag(bag, pairs, random, groupOf);
        ids.push(draw.id);
        bag = draw.bag;
      }
      for (let index = 1; index < ids.length; index += 1) {
        expect(groupOf(ids[index] ?? "")).not.toBe(groupOf(ids[index - 1] ?? ""));
      }
      expect(ids.slice(0, pairs.length).toSorted()).toEqual([...pairs].toSorted());
    }
  });

  test("opens a fresh bag with either group, not always the larger one", () => {
    const ids = ["a1", "a2", "a3", "b1"] as const;
    const openers = new Set(
      Array.from({ length: 40 }, (_, seed) => {
        let state = seed + 1;
        const random = () => {
          state = (state * 16_807) % 2_147_483_647;
          return state / 2_147_483_647;
        };

        return drawFromBag(EMPTY_BAG, ids, random, (id) => id.charAt(0)).id.charAt(0);
      }),
    );

    expect(openers).toEqual(new Set(["a", "b"]));
  });

  test("drops stored scene ids that are no longer in the catalog", () => {
    const draw = drawFromBag({ last: null, queue: ["retired", "c"] }, IDS, seeded(3));

    expect(draw.id).toBe("c");
    expect(draw.bag).toEqual({ last: "c", queue: [] });
  });

  test("stays on catalog ids when the random source misbehaves", () => {
    for (const value of [Number.NaN, -3, 1, 7, Number.POSITIVE_INFINITY]) {
      const ids = drawMany(8, () => value);
      for (const id of ids) {
        expect(IDS).toContain(id);
      }
    }
  });
});

describe("shuffled", () => {
  test("returns a permutation and is repeatable for the same seed", () => {
    const first = shuffled(IDS, seeded(9));

    expect(first.toSorted()).toEqual([...IDS]);
    expect(shuffled(IDS, seeded(9))).toEqual(first);
  });

  test("leaves the input untouched", () => {
    const input = ["x", "y", "z"];
    shuffled(input, seeded(2));

    expect(input).toEqual(["x", "y", "z"]);
  });
});

describe("unitRandom", () => {
  test("clamps values into [0, 1)", () => {
    expect(unitRandom(() => -1)).toBe(0);
    expect(unitRandom(() => 1)).toBeLessThan(1);
    expect(unitRandom(() => Number.NaN)).toBe(0);
    expect(unitRandom(() => 0.25)).toBe(0.25);
  });
});

describe("parseBag", () => {
  test("restores a stored bag", () => {
    expect(parseBag(JSON.stringify({ last: "a", queue: ["b", "c"] }))).toEqual({
      last: "a",
      queue: ["b", "c"],
    });
  });

  test("falls back to an empty bag for missing, malformed or mistyped storage", () => {
    for (const raw of [null, "", "{not json", "[]", JSON.stringify({ queue: [1], last: null })]) {
      expect(parseBag(raw)).toEqual(EMPTY_BAG);
    }
  });
});
