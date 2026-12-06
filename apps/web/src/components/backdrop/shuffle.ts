import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface ShuffleBag {
  readonly queue: readonly string[];
  readonly last: string | null;
}

export interface ShuffleDraw {
  readonly id: string;
  readonly bag: ShuffleBag;
}

const ShuffleBagSchema = Schema.Struct({
  queue: Schema.Array(Schema.String),
  last: Schema.NullOr(Schema.String),
});

const decodeBag = Schema.decodeUnknownOption(ShuffleBagSchema);

export const EMPTY_BAG: ShuffleBag = { last: null, queue: [] };

export const unitRandom = (random: () => number): number => {
  const value = random();

  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.999_999) : 0;
};

export const shuffled = <T>(items: readonly T[], random: () => number): T[] => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(unitRandom(random) * (index + 1));
    const current = result[index] as T;
    result[index] = result[swap] as T;
    result[swap] = current;
  }

  return result;
};

const identity = (id: string) => id;

const groupCounts = (ids: readonly string[], groupOf: (id: string) => string) => {
  const counts = new Map<string, number>();
  for (const id of ids) {
    counts.set(groupOf(id), (counts.get(groupOf(id)) ?? 0) + 1);
  }

  return counts;
};

// Takes ids in shuffled order, but always from the group with the most ids
// left that differs from the one just shown, so no group shows twice in a
// row whenever that is possible. A fresh bag opens with its first shuffled
// id, so the larger group does not always go first.
const spreadGroups = (
  order: readonly string[],
  last: string | null,
  groupOf: (id: string) => string,
): string[] => {
  const remaining = [...order];
  const opener = last === null ? remaining.shift() : undefined;
  const result = opener === undefined ? [] : [opener];
  const shown = opener ?? last;
  let previous = shown === null ? null : groupOf(shown);
  while (remaining.length > 0) {
    const counts = groupCounts(remaining, groupOf);
    let pick = 0;
    let best = -1;
    for (const [at, id] of remaining.entries()) {
      const group = groupOf(id);
      const count = group === previous ? -1 : (counts.get(group) ?? 0);
      if (count > best) {
        best = count;
        pick = at;
      }
    }
    const [id] = remaining.splice(pick, 1);
    if (id === undefined) {
      break;
    }
    result.push(id);
    previous = groupOf(id);
  }

  return result;
};

const refill = (
  ids: readonly string[],
  last: string | null,
  random: () => number,
  groupOf: (id: string) => string,
): string[] => spreadGroups(shuffled(ids, random), last, groupOf);

export const drawFromBag = (
  bag: ShuffleBag,
  ids: readonly [string, ...string[]],
  random: () => number,
  groupOf: (id: string) => string = identity,
): ShuffleDraw => {
  const known = bag.queue.filter((id) => ids.includes(id));
  const queue = known.length > 0 ? known : refill(ids, bag.last, random, groupOf);
  const [id = ids[0], ...rest] = queue;

  return { bag: { last: id, queue: rest }, id };
};

export const parseBag = (raw: string | null): ShuffleBag => {
  if (raw === null) {
    return EMPTY_BAG;
  }
  try {
    const decoded = decodeBag(JSON.parse(raw));
    return Option.isSome(decoded) ? decoded.value : EMPTY_BAG;
  } catch {
    return EMPTY_BAG;
  }
};
