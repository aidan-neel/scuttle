export interface LruCache<K, V> {
  readonly get: (key: K) => V | undefined;
  readonly set: (key: K, value: V) => void;
  readonly size: () => number;
  readonly weight: () => number;
}

interface LruWeightLimit<K, V> {
  readonly maxWeight: number;
  readonly weigh: (key: K, value: V) => number;
}

/**
 * A Map in recency order: reads move an entry to the end and inserts evict from the front until
 * the cache holds at most `capacity` entries and, with `limit`, at most `limit.maxWeight` in total.
 * A single entry heavier than `maxWeight` is never stored.
 */
export const createLruCache = <K, V>(
  capacity: number,
  limit?: LruWeightLimit<K, V>,
): LruCache<K, V> => {
  const entries = new Map<K, { readonly value: V; readonly weight: number }>();
  let total = 0;

  const remove = (key: K) => {
    const entry = entries.get(key);
    if (entry === undefined) return;

    entries.delete(key);
    total -= entry.weight;
  };

  const get = (key: K) => {
    const entry = entries.get(key);
    if (entry === undefined) return undefined;

    entries.delete(key);
    entries.set(key, entry);
    return entry.value;
  };

  const set = (key: K, value: V) => {
    remove(key);
    const weight = limit?.weigh(key, value) ?? 0;
    if (limit !== undefined && weight > limit.maxWeight) return;

    entries.set(key, { value, weight });
    total += weight;
    const maxWeight = limit?.maxWeight ?? Number.POSITIVE_INFINITY;
    while (entries.size > capacity || total > maxWeight) {
      const oldest = entries.keys().next();
      if (oldest.done) return;
      remove(oldest.value);
    }
  };

  return { get, set, size: () => entries.size, weight: () => total };
};
