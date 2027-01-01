import { describe, expect, test } from "bun:test";
import { codeTarget, shortPhrase } from "../../../src/components/ui/CodePill.tsx";
import { rollTokens } from "../../../src/components/ui/RollingText.tsx";

describe("rollTokens", () => {
  test("keys digits by their distance from the end so the seconds digit keeps its key", () => {
    expect(rollTokens("9s").map((token) => token.key)).toEqual(["d1", "c0s"]);
    expect(rollTokens("10s").map((token) => token.key)).toEqual(["d2", "d1", "c0s"]);
    expect(
      rollTokens("1m 05s")
        .filter((token) => token.digit)
        .map((token) => token.char),
    ).toEqual(["1", "0", "5"]);
  });
});

describe("codeTarget", () => {
  test("frames a path or a quoted query", () => {
    expect(codeTarget("Reading src/billing/charges.ts")).toEqual({
      verb: "Reading",
      target: "src/billing/charges.ts",
    });
    expect(codeTarget('Searched "idempotency"')).toEqual({
      verb: "Searched",
      target: '"idempotency"',
    });
  });

  test("leaves prose targets plain", () => {
    expect(codeTarget("Writing the reply")).toBeNull();
    expect(codeTarget("Read a file")).toBeNull();
    expect(codeTarget("Running bun test")).toBeNull();
  });
});

describe("shortPhrase", () => {
  test("keeps a file's name and drops its folder", () => {
    expect(shortPhrase("Editing src/routes/replay.ts")).toBe("Editing replay.ts");
    expect(shortPhrase("Reading src/routes/")).toBe("Reading routes");
    expect(shortPhrase("Reading README.md")).toBe("Reading README.md");
  });

  test("leaves searches and prose as they are", () => {
    expect(shortPhrase('Searched "a/b"')).toBe('Searched "a/b"');
    expect(shortPhrase("Running bun test")).toBe("Running bun test");
  });
});
