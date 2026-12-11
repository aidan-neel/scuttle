import { describe, expect, it } from "bun:test";
import type { PromptChipSpan } from "@scuttle/contracts";
import { splitPromptChips } from "../../../src/components/thread/promptChipParts.ts";

const image = (at: number, attachment = 0): PromptChipSpan => ({
  start: at,
  end: at,
  chip: { kind: "image", attachment },
});

const snippet = (start: number, end: number, attachment: number): PromptChipSpan => ({
  start,
  end,
  chip: { kind: "snippet", attachment, lineCount: 3 },
});

describe("splitPromptChips", () => {
  it("replaces a token span with its chip and keeps the text around it", () => {
    const prompt = "see [Snippet: Pasted text 1] please";

    expect(splitPromptChips(prompt, 1, [snippet(4, 28, 0)])).toEqual([
      { kind: "text", text: "see " },
      { kind: "chip", chip: { kind: "snippet", attachment: 0, lineCount: 3 }, imageNumber: null },
      { kind: "text", text: " please" },
    ]);
  });

  it("adds display spaces around an image that sat between words", () => {
    const parts = splitPromptChips("compare with that", 1, [image(8)]);

    expect(parts).toEqual([
      { kind: "text", text: "compare " },
      { kind: "chip", chip: { kind: "image", attachment: 0 }, imageNumber: 1 },
      { kind: "text", text: " with that" },
    ]);
  });

  it("numbers images in order and spaces images that share an offset", () => {
    const parts = splitPromptChips("", 2, [image(0, 0), image(0, 1)]);

    expect(parts).toEqual([
      { kind: "chip", chip: { kind: "image", attachment: 0 }, imageNumber: 1 },
      { kind: "text", text: " " },
      { kind: "chip", chip: { kind: "image", attachment: 1 }, imageNumber: 2 },
    ]);
  });

  it("leaves no space before punctuation that follows an image", () => {
    const parts = splitPromptChips("look here.", 1, [image(9)]);

    expect(parts.map((part) => (part.kind === "text" ? part.text : "#"))).toEqual([
      "look here ",
      "#",
      ".",
    ]);
  });

  it("drops spans that point past the prompt or at a missing attachment", () => {
    const parts = splitPromptChips("hi", 0, [image(0), snippet(0, 40, 0)]);

    expect(parts).toEqual([{ kind: "text", text: "hi" }]);
  });
});
