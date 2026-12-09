import { describe, expect, test } from "bun:test";
import { memoByRefs } from "../../src/lib/refMemo.ts";

describe("memoByRefs", () => {
  test("computes once per combination of argument references", () => {
    let calls = 0;
    const join = memoByRefs((a: ReadonlyArray<string>, b: ReadonlyArray<string>) => {
      calls += 1;
      return [...a, ...b];
    });
    const a = ["a"];
    const b = ["b"];

    const first = join(a, b);
    expect(join(a, b)).toBe(first);
    expect(calls).toBe(1);

    expect(join(a, ["b"])).toEqual(["a", "b"]);
    expect(join(a, ["b"])).not.toBe(first);
    expect(calls).toBe(3);
  });

  test("caches a computed undefined instead of computing it again", () => {
    let calls = 0;
    const find = memoByRefs((items: ReadonlyArray<string>) => {
      calls += 1;
      return items.find((item) => item === "missing");
    });
    const items = ["a"];

    expect(find(items)).toBeUndefined();
    expect(find(items)).toBeUndefined();
    expect(calls).toBe(1);
  });
});
