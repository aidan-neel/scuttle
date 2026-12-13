/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { EMPTY_VIEW, nextComposerView } from "../../../src/components/home/composerView.ts";
import { readPaletteTrigger } from "../../../src/components/home/useComposerPalette.ts";

const text = (value: string) => ({
  segments: [{ kind: "text" as const, text: value }],
  embeds: [],
});
const caretAtEnd = (value: string) => ({ nodeKey: "n1", text: value, offset: value.length });

describe("nextComposerView", () => {
  test("keeps the same view while plain text grows, so the composer does not render per key", () => {
    const typed = nextComposerView(EMPTY_VIEW, text("h"), null, true);
    expect(typed.hasDraft).toBe(true);

    expect(nextComposerView(typed, text("hello"), null, true)).toBe(typed);
  });

  test("keeps the same view when only the caret moves outside a trigger", () => {
    const typed = nextComposerView(EMPTY_VIEW, text("hello"), null, true);

    expect(
      nextComposerView(typed, text("hello"), readPaletteTrigger(caretAtEnd("he")), false),
    ).toBe(typed);
  });

  test("changes when a trigger opens or its query changes", () => {
    const typed = nextComposerView(EMPTY_VIEW, text("ask @"), null, true);
    const opened = nextComposerView(
      typed,
      text("ask @"),
      readPaletteTrigger(caretAtEnd("ask @")),
      true,
    );
    expect(opened.trigger).toMatchObject({ kind: "mention", query: "" });

    const sameQuery = readPaletteTrigger(caretAtEnd("ask @"));
    expect(nextComposerView(opened, text("ask @"), sameQuery, false)).toBe(opened);

    const narrowed = nextComposerView(
      opened,
      text("ask @si"),
      readPaletteTrigger(caretAtEnd("ask @si")),
      true,
    );
    expect(narrowed.trigger?.query).toBe("si");
  });

  test("flips to no draft once the text is cleared", () => {
    const typed = nextComposerView(EMPTY_VIEW, text("hello"), null, true);

    expect(nextComposerView(typed, { segments: [], embeds: [] }, null, true).hasDraft).toBe(false);
  });

  test("counts neither whitespace nor a lone command chip as a draft", () => {
    const blank = nextComposerView(EMPTY_VIEW, text("  \n "), null, true);
    expect(blank.hasDraft).toBe(false);

    const command = {
      segments: [
        {
          kind: "embed" as const,
          embed: { kind: "command" as const, id: "c1", command: "plan" as const, label: "Plan" },
        },
      ],
      embeds: [],
    };
    expect(nextComposerView(EMPTY_VIEW, command, null, true).hasDraft).toBe(false);

    const spoken = {
      segments: [{ kind: "text" as const, text: "hello " }, ...command.segments],
      embeds: [],
    };
    expect(nextComposerView(EMPTY_VIEW, spoken, null, true).hasDraft).toBe(true);
  });
});
