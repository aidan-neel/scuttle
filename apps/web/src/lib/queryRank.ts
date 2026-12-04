const EXACT_TIER = 0;
const PREFIX_TIER = 1;
const WORD_TIER = 2;
const SUBSTRING_TIER = 3;

export const FALLBACK_TIER = SUBSTRING_TIER + 1;

const isWordChar = (char: string) => /[\p{L}\p{N}]/u.test(char);

const fieldTier = (field: string, needle: string): number | null => {
  if (field === needle) return EXACT_TIER;
  if (field.startsWith(needle)) return PREFIX_TIER;

  let index = field.indexOf(needle);
  if (index < 0) return null;

  while (index >= 0) {
    if (!isWordChar(field.charAt(index - 1))) return WORD_TIER;
    index = field.indexOf(needle, index + 1);
  }

  return SUBSTRING_TIER;
};

export function queryTier(fields: ReadonlyArray<string>, query: string): number | null {
  const needle = query.toLowerCase();
  let best: number | null = null;

  for (const field of fields) {
    const tier = fieldTier(field.toLowerCase(), needle);
    if (tier !== null && (best === null || tier < best)) best = tier;
  }

  return best;
}

export interface Ranked<T> {
  readonly items: ReadonlyArray<T>;
  readonly bestTier: number | null;
}

export function rankByQuery<T>(
  items: ReadonlyArray<T>,
  query: string,
  tierOf: (item: T) => number | null,
): Ranked<T> {
  if (query.length === 0) return { items, bestTier: null };

  const ranked = items
    .flatMap((item) => {
      const tier = tierOf(item);
      return tier === null ? [] : [{ item, tier }];
    })
    .toSorted((a, b) => a.tier - b.tier);

  return { items: ranked.map(({ item }) => item), bestTier: ranked[0]?.tier ?? null };
}
