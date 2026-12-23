import { describe, expect, test } from "bun:test";

import { ditherPaths } from "../src/lib/dither";

describe("ditherPaths", () => {
  test("joins neighbouring cells of one tone into a single run per row", () => {
    const paths = ditherPaths({ columns: 4, rows: 2, tones: 2 }, () => 1);

    expect(paths).toEqual(["", "M0 0h4v1h-4zM0 1h4v1h-4z"]);
  });

  test("splits a row where the tone changes", () => {
    const paths = ditherPaths({ columns: 4, rows: 1, tones: 2 }, (column) => (column < 2 ? 0 : 1));

    expect(paths).toEqual(["M0 0h2v1h-2z", "M2 0h2v1h-2z"]);
  });

  test("keeps fields brighter than the last tone on the last tone", () => {
    const paths = ditherPaths({ columns: 1, rows: 1, tones: 2 }, () => 9);

    expect(paths).toEqual(["", "M0 0h1v1h-1z"]);
  });
});
