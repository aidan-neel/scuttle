import { describe, expect, test } from "bun:test";
import { resourceValue } from "@scuttle/client-runtime";
import { createResourceCache } from "@/lib/resourceCache.ts";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const scripted = (replies: Array<() => Promise<string>>) => {
  const calls: string[] = [];
  const cache = createResourceCache<string>({
    fetch: (key) => {
      calls.push(key);
      const next = replies.shift();
      return next === undefined ? Promise.resolve(`${key}:extra`) : next();
    },
    describeError: (error) => (error instanceof Error ? error.message : "failed"),
  });
  return { cache, calls };
};

describe("resource cache", () => {
  test("concurrent refreshes share one request", async () => {
    const { cache, calls } = scripted([() => Promise.resolve("v1")]);
    cache.refresh("k");
    cache.refresh("k");
    await flush();

    expect(calls).toEqual(["k"]);
    expect(resourceValue(cache.get("k"))).toBe("v1");
  });

  test("a failed refresh keeps the cached value and records the error", async () => {
    const { cache } = scripted([
      () => Promise.resolve("v1"),
      () => Promise.reject(new Error("offline")),
      () => Promise.reject(new Error("still offline")),
    ]);
    cache.refresh("k");
    await flush();
    cache.refresh("k");
    expect(cache.get("k").kind).toBe("revalidating");
    await flush();

    expect(cache.get("k")).toMatchObject({
      kind: "ready",
      value: "v1",
      stale: true,
      error: "offline",
    });
    await expect(cache.ensure("k")).resolves.toBe("v1");
  });

  test("ensure rejects only when there has never been a value", async () => {
    const { cache } = scripted([() => Promise.reject(new Error("offline"))]);

    await expect(cache.ensure("k")).rejects.toThrow("offline");
  });

  test("a push delta during a refresh triggers one more fetch, since the response may predate it", async () => {
    let release: (value: string) => void = () => undefined;
    const { cache, calls } = scripted([
      () => Promise.resolve("v1"),
      () => new Promise<string>((resolve) => (release = resolve)),
      () => Promise.resolve("v3"),
    ]);
    cache.refresh("k");
    await flush();
    cache.refresh("k");
    cache.patch("k", (value) => `${value}+push`);
    expect(resourceValue(cache.get("k"))).toBe("v1+push");

    release("v2");
    await flush();
    await flush();
    expect(calls).toEqual(["k", "k", "k"]);
    expect(resourceValue(cache.get("k"))).toBe("v3");
  });

  test("entries keep one snapshot object until something changes", async () => {
    const { cache } = scripted([() => Promise.resolve("v1")]);
    const before = cache.entries();
    expect(cache.entries()).toBe(before);
    cache.refresh("k");
    await flush();

    expect(cache.entries()).not.toBe(before);
    expect(cache.entries().get("k")?.kind).toBe("ready");
  });

  test("refreshIfStale skips fresh entries and refetches after expiry or invalidation", async () => {
    const { cache, calls } = scripted([
      () => Promise.resolve("v1"),
      () => Promise.resolve("v2"),
      () => Promise.resolve("v3"),
    ]);
    cache.refreshIfStale("k", 5_000);
    await flush();
    expect(calls).toEqual(["k"]);

    cache.refreshIfStale("k", 5_000);
    await flush();
    expect(calls).toEqual(["k"]);

    cache.invalidate("k");
    cache.refreshIfStale("k", 5_000);
    await flush();
    expect(calls).toEqual(["k", "k"]);
    expect(resourceValue(cache.get("k"))).toBe("v2");

    cache.refreshIfStale("k", 0);
    await flush();
    expect(calls).toEqual(["k", "k", "k"]);
    expect(resourceValue(cache.get("k"))).toBe("v3");
  });
});
