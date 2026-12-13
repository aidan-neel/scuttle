import { describe, expect, test } from "bun:test";
import type { Token } from "marked";
import { lexMarkdown } from "../../../src/components/thread/markdownLex.ts";
import {
  createMarkdownStreamCache,
  lexStreamingMarkdown,
} from "../../../src/components/thread/markdownStream.ts";

const REPORT = "AUDIT-A: blank IDs pass `ids.ts`\nParent answer: Edge case A only.";

const inlineTypes = (tokens: ReadonlyArray<Token>) =>
  tokens.flatMap((token) =>
    "tokens" in token && Array.isArray(token.tokens) ? token.tokens.map((t) => t.type) : [],
  );

describe("lexMarkdown", () => {
  test("keeps a labelled line off the title line when one newline separates them", () => {
    expect(inlineTypes(lexMarkdown(REPORT))).toEqual(["text", "codespan", "br", "text"]);
  });

  test("breaks the same way while the reply is still streaming", () => {
    const { settled, tail } = lexStreamingMarkdown(REPORT, createMarkdownStreamCache());
    expect(inlineTypes([...settled, ...tail])).toContain("br");
  });

  test("treats a single newline as a space in a hard-wrapped document", () => {
    expect(inlineTypes(lexMarkdown("A sentence wrapped\nat eighty columns.", true))).toEqual([
      "text",
    ]);
  });

  test("still reads GFM tables", () => {
    expect(lexMarkdown("| a |\n| - |\n| 1 |")[0]?.type).toBe("table");
  });

  test("hands back the tokens it already lexed for the same text", () => {
    const text = "A settled reply about `ids.ts` and its ids.";

    expect(lexMarkdown(text)).toBe(lexMarkdown(text));
    expect(lexMarkdown(text)).not.toBe(lexMarkdown(text, true));
  });

  test("lexes a reply too large to keep every time", () => {
    const text = `${"A long line of prose. ".repeat(6_000)}\n\nTail.`;
    expect(text.length).toBeGreaterThan(64 * 1024);

    expect(lexMarkdown(text)).not.toBe(lexMarkdown(text));
  });
});
