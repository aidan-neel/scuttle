import { describe, expect, mock, test } from "bun:test";
import { memoizeUntilRejected } from "@/lib/memoizeUntilRejected.ts";

describe("memoizeUntilRejected", () => {
  test("shares one pending promise between callers", async () => {
    const create = mock(async () => "highlighter");
    const get = memoizeUntilRejected(create);

    expect(get()).toBe(get());
    expect(await get()).toBe("highlighter");
    expect(create).toHaveBeenCalledTimes(1);
  });

  test("forgets a rejected promise so the next call creates again and recovers", async () => {
    let attempt = 0;
    const create = mock(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("theme chunk failed to load");
      return "highlighter";
    });
    const get = memoizeUntilRejected(create);

    await expect(get()).rejects.toThrow("theme chunk failed to load");
    expect(await get()).toBe("highlighter");
    expect(await get()).toBe("highlighter");
    expect(create).toHaveBeenCalledTimes(2);
  });
});
