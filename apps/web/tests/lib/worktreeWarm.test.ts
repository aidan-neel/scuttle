/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { warmOnce } from "../../src/lib/worktreeResources.ts";

describe("warmOnce", () => {
  test("runs once per key inside the interval and again after it", () => {
    let runs = 0;
    const warm = () => {
      runs += 1;
    };

    expect(warmOnce("project-a", warm, 1_000)).toBe(true);
    expect(warmOnce("project-a", warm, 3_000)).toBe(false);
    expect(warmOnce("project-b", warm, 3_000)).toBe(true);
    expect(warmOnce("project-a", warm, 7_000)).toBe(true);
    expect(runs).toBe(3);
  });
});
