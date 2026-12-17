import { describe, expect, test } from "bun:test";
import {
  normalizeSectionMenu,
  type SectionMenuEntry,
} from "../../../src/components/shell/SectionHeader.tsx";

const noop = () => undefined;

const action = (label: string): SectionMenuEntry => ({
  kind: "action",
  label,
  onSelect: noop,
});

const shape = (entries: ReadonlyArray<SectionMenuEntry>) =>
  normalizeSectionMenu(entries).map((entry) => (entry.kind === "separator" ? "|" : entry.label));

describe("normalizeSectionMenu", () => {
  test("strips leading and trailing separators", () => {
    const entries: ReadonlyArray<SectionMenuEntry> = [
      { kind: "separator" },
      action("New thread"),
      { kind: "separator" },
      action("Open thread"),
      { kind: "separator" },
    ];

    expect(shape(entries)).toEqual(["New thread", "|", "Open thread"]);
  });

  test("collapses consecutive separators into one", () => {
    const entries: ReadonlyArray<SectionMenuEntry> = [
      action("New thread"),
      { kind: "separator" },
      { kind: "separator" },
      action("Open thread"),
      { kind: "separator" },
      { kind: "separator" },
      action("Settle all idle threads"),
    ];

    expect(shape(entries)).toEqual([
      "New thread",
      "|",
      "Open thread",
      "|",
      "Settle all idle threads",
    ]);
  });

  test("removes a menu made only of separators", () => {
    expect(shape([{ kind: "separator" }, { kind: "separator" }])).toEqual([]);
  });
});
