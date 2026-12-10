import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { keepValidPromptChips, PromptChips, type PromptChipSpan } from "../src/promptChips.ts";

const image = (start: number, attachment = 0): PromptChipSpan => ({
  start,
  end: start,
  chip: { kind: "image", attachment },
});
const snippet = (start: number, end: number, attachment: number): PromptChipSpan => ({
  start,
  end,
  chip: { kind: "snippet", attachment, lineCount: 18 },
});

describe("keepValidPromptChips", () => {
  test("keeps ordered spans inside the prompt that point at an attachment", () => {
    const chips = [image(4), snippet(4, 28, 1), image(28, 2)];
    expect(keepValidPromptChips("see [Snippet: Pasted text 1] ", 3, chips)).toEqual(chips);
  });

  test("drops spans past the prompt, out of order, or naming a missing attachment", () => {
    const prompt = "hello world";
    expect(keepValidPromptChips(prompt, 1, [image(20)])).toEqual([]);
    expect(keepValidPromptChips(prompt, 1, [snippet(6, 11, 0), image(2)])).toEqual([
      snippet(6, 11, 0),
    ]);
    expect(keepValidPromptChips(prompt, 1, [image(3, 1)])).toEqual([]);
    expect(keepValidPromptChips(prompt, 1, [snippet(5, 2, 0)])).toEqual([]);
  });

  test("keeps chips without an attachment, such as a mention", () => {
    const mention: PromptChipSpan = {
      start: 0,
      end: 6,
      chip: { kind: "context", target: "agent", key: "agent:a1", label: "Sivir" },
    };
    expect(keepValidPromptChips("@Sivir hi", 0, [mention])).toEqual([mention]);
  });
});

describe("PromptChips", () => {
  test("rejects negative and fractional offsets", () => {
    const decode = Schema.decodeUnknownOption(PromptChips);
    expect(decode([{ start: -1, end: 0, chip: { kind: "image", attachment: 0 } }])._tag).toBe(
      "None",
    );
    expect(decode([{ start: 0.5, end: 1, chip: { kind: "image", attachment: 0 } }])._tag).toBe(
      "None",
    );
    expect(decode([image(0)])._tag).toBe("Some");
  });
});
