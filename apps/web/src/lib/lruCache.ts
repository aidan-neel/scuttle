export interface LruCache<K, V> {
  readonly get: (key: K) => V | undefined;
  readonly set: (key: K, value: V) => void;
  readonly size: () => number;
}

/** A Map in recency order: reads move an entry to the end and inserts evict from the front. */
export const createLruCache = <K, V>(capacity: number): LruCache<K, V> => {
  const entries = new Map<K, V>();

  const get = (key: K) => {
    const value = entries.get(key);
    if (value === undefined) return undefined;

    entries.delete(key);
    entries.set(key, value);
    return value;
  };

  const set = (key: K, value: V) => {
    entries.delete(key);
    entries.set(key, value);
    if (entries.size <= capacity) return;

    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  };

  return { get, set, size: () => entries.size };
};
