import { describe, expect, test } from "bun:test";
import { formatMarkdownImage, imageAltText } from "../src/markdownTokens.ts";

describe("formatMarkdownImage", () => {
  test("escapes alt text that would end the image early or add formatting", () => {
    expect(formatMarkdownImage("a](b) *c*\nd", "/x")).toBe("![a\\](b) \\*c\\* d](/x)");
  });

  test("escapes quotes in a title", () => {
    expect(formatMarkdownImage("a", "/x", 'say "hi"')).toBe('![a](/x "say \\"hi\\"")');
  });
});

describe("imageAltText", () => {
  test("joins formatted alt text into plain text", () => {
    expect(
      imageAltText({
        type: "image",
        raw: "",
        text: "a *b*",
        tokens: [
          { type: "text", raw: "a ", text: "a " },
          { type: "em", raw: "*b*", text: "b", tokens: [{ type: "text", raw: "b", text: "b" }] },
        ],
      }),
    ).toBe("a b");
  });
});
