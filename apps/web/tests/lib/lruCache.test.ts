import { describe, expect, test } from "bun:test";
import { createLruCache } from "@/lib/lruCache.ts";

describe("createLruCache", () => {
  test("evicts the least recently used entry once it holds more than its capacity", () => {
    const cache = createLruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
    expect(cache.size()).toBe(2);
  });

  test("keeps an entry that was read recently and evicts the older one instead", () => {
    const cache = createLruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);

    expect(cache.get("a")).toBe(1);
    expect(cache.get("b")).toBeUndefined();
  });

  test("replaces a value without growing when the key is set again", () => {
    const cache = createLruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("a", 2);

    expect(cache.get("a")).toBe(2);
    expect(cache.size()).toBe(1);
  });

  test("stays bounded across many more distinct keys than its capacity", () => {
    const cache = createLruCache<number, number>(1024);
    for (let key = 0; key < 5000; key++) cache.set(key, key);

    expect(cache.size()).toBe(1024);
    expect(cache.get(5000 - 1024)).toBe(5000 - 1024);
    expect(cache.get(5000 - 1025)).toBeUndefined();
  });

  test("evicts the oldest entries once their total weight passes maxWeight", () => {
    const cache = createLruCache<string, string>(100, {
      maxWeight: 10,
      weigh: (_key, value) => value.length,
    });
    cache.set("a", "xxxx");
    cache.set("b", "xxxx");
    cache.get("a");
    cache.set("c", "xxxx");

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("xxxx");
    expect(cache.get("c")).toBe("xxxx");
    expect(cache.weight()).toBe(8);
  });

  test("never stores an entry heavier than maxWeight and drops the value it replaced", () => {
    const cache = createLruCache<string, string>(100, {
      maxWeight: 10,
      weigh: (_key, value) => value.length,
    });
    cache.set("small", "xx");
    cache.set("big", "x".repeat(11));
    cache.set("small", "x".repeat(11));

    expect(cache.get("big")).toBeUndefined();
    expect(cache.get("small")).toBeUndefined();
    expect(cache.size()).toBe(0);
    expect(cache.weight()).toBe(0);
  });

  test("counts the weight of a replaced key once", () => {
    const cache = createLruCache<string, string>(100, {
      maxWeight: 10,
      weigh: (_key, value) => value.length,
    });
    cache.set("a", "xxx");
    cache.set("a", "xxxxx");

    expect(cache.weight()).toBe(5);
  });
});
