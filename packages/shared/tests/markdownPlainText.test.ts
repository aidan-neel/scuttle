import { describe, expect, it } from "bun:test";
import { markdownToPlainText } from "../src/markdownPlainText.ts";

describe("markdownToPlainText", () => {
  it("drops emphasis, code ticks, and link targets while keeping their words", () => {
    expect(
      markdownToPlainText(
        '**Totals:** `33` of [SCUT-1](scuttle-issue://abc) don\'t have "tests" & <docs>',
      ),
    ).toBe('Totals: 33 of SCUT-1 don\'t have "tests" & <docs>');
  });

  it("reads a table as separated cells instead of pipes", () => {
    expect(markdownToPlainText("Fixed:\n\n| Was | Now |\n|---|---|\n| `a` | b |\n\nDone.")).toBe(
      "Fixed: Was · Now; a · b Done.",
    );
  });

  it("joins headings, list items, and code blocks onto one line", () => {
    expect(markdownToPlainText("## Report\n\n- one\n- *two*\n\n```sh\nbun test\n```")).toBe(
      "Report one; two bun test",
    );
  });
});
