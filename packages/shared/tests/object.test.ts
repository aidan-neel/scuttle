import { describe, expect, test } from "bun:test";
import { omitUndefined } from "../src/object.ts";

describe("omitUndefined", () => {
  test("drops keys whose value is undefined and keeps every other value", () => {
    const result = omitUndefined({ a: 1, b: undefined, c: "", d: 0, e: false, f: null });
    expect(result).toEqual({ a: 1, c: "", d: 0, e: false, f: null });
    expect(Object.keys(result)).toEqual(["a", "c", "d", "e", "f"]);
  });

  test("returns an empty object when every value is undefined", () => {
    expect(Object.keys(omitUndefined({ a: undefined, b: undefined }))).toEqual([]);
  });
});
