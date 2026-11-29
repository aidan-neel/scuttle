import { describe, expect, test } from "bun:test";
import {
  applyAliasPreview,
  parseAliases,
  upsertEntry,
  validateDictionary,
} from "@/speech/voiceDictionary.ts";

const WORDS = [
  { term: "T3 Code", aliases: ["TJ Joat", "tea three code"] },
  { term: "Scuttle", aliases: ["skuttle"] },
];

describe("applyAliasPreview", () => {
  test("replaces whole-word aliases case-insensitively with the term", () => {
    expect(applyAliasPreview("open tj joat in Skuttle.", WORDS)).toBe("open T3 Code in Scuttle.");
    expect(applyAliasPreview("Tea  three code rocks", WORDS)).toBe("T3 Code rocks");
  });

  test("leaves partial-word matches and alias-free text alone", () => {
    expect(applyAliasPreview("skuttlebutt", WORDS)).toBe("skuttlebutt");
    expect(applyAliasPreview("nothing here", [])).toBe("nothing here");
  });
});

describe("dictionary editing", () => {
  test("parses comma-separated aliases and trims blanks", () => {
    expect(parseAliases(" TJ Joat, ,tea three  code ")).toEqual(["TJ Joat", "tea three code"]);
  });

  test("adds and edits entries in place", () => {
    const added = upsertEntry(WORDS, null, { term: " Effect ", aliases: "e fact" });
    expect(added.at(-1)).toEqual({ term: "Effect", aliases: ["e fact"] });
    const edited = upsertEntry(WORDS, 1, { term: "Scuttle", aliases: "" });
    expect(edited[1]).toEqual({ term: "Scuttle", aliases: [] });
  });

  test("rejects duplicates across terms and aliases before the server does", () => {
    expect(validateDictionary(WORDS)).toBeNull();
    expect(validateDictionary([...WORDS, { term: "skuttle", aliases: [] }])).toContain(
      "more than once",
    );
    expect(
      validateDictionary([{ term: "x", aliases: Array.from({ length: 9 }, (_, i) => `a${i}`) }]),
    ).toContain("aliases");
    expect(validateDictionary([{ term: "a".repeat(51), aliases: [] }])).toContain("longer than 50");
  });
});
