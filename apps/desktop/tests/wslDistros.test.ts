import { describe, expect, it } from "bun:test";
import { listWslDistros } from "../src/bun/wslDistros.ts";

describe("listWslDistros", () => {
  it("parses the distributions wsl.exe lists", async () => {
    const listing = "  NAME      STATE           VERSION\n* Ubuntu    Running         2\n";

    expect(await listWslDistros(["printf", listing])).toEqual([
      { name: "Ubuntu", isDefault: true, state: "Running", version: 2 },
    ]);
  });

  it("gives up on a wsl.exe that never answers", async () => {
    const startedAt = Date.now();

    expect(await listWslDistros(["sleep", "30"], 100)).toEqual([]);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });
});
