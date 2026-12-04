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

const refill = (ids: readonly string[], last: string | null, random: () => number): string[] => {
  const order = shuffled(ids, random);
  if (order.length > 1 && order[0] === last) {
    const [first, second, ...rest] = order;
    return [second as string, first as string, ...rest];
  }

  return order;
};

export const drawFromBag = (
  bag: ShuffleBag,
  ids: readonly [string, ...string[]],
  random: () => number,
): ShuffleDraw => {
  const known = bag.queue.filter((id) => ids.includes(id));
  const queue = known.length > 0 ? known : refill(ids, bag.last, random);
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
