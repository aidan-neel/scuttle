import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { isClearCommandPrompt } from "@/components/home/ComposerSlashMenu.tsx";
import {
  ContextBoundaryDivider,
  ContextClearedDivider,
  contextTailBoundary,
  isContextClearedTail,
} from "@/components/thread/ContextClearedDivider.tsx";

describe("isClearCommandPrompt", () => {
  test("matches a standalone /clear", () => {
    expect(isClearCommandPrompt("/clear", 0)).toBe(true);
  });

  test("matches /clear surrounded by whitespace", () => {
    expect(isClearCommandPrompt("  /clear\n", 0)).toBe(true);
  });

  test("rejects /clear followed by extra text", () => {
    expect(isClearCommandPrompt("/clear now", 0)).toBe(false);
  });

  test("rejects /clear when attachments are present", () => {
    expect(isClearCommandPrompt("/clear", 1)).toBe(false);
  });

  test("rejects other commands", () => {
    expect(isClearCommandPrompt("/compact", 0)).toBe(false);
  });
});

describe("isContextClearedTail", () => {
  test("is false with no turns", () => {
    expect(isContextClearedTail([], { sessionEpoch: 1 })).toBe(false);
  });

  test("is false when the thread epoch matches the last turn", () => {
    expect(isContextClearedTail([{ sessionEpoch: 1 }], { sessionEpoch: 1 })).toBe(false);
  });

  test("is true when the epoch advanced and there is no summary", () => {
    expect(isContextClearedTail([{ sessionEpoch: 0 }], { sessionEpoch: 1 })).toBe(true);
  });

  test("is false when the epoch advanced but a summary is active", () => {
    expect(
      isContextClearedTail([{ sessionEpoch: 0 }], { sessionEpoch: 1, activeSummary: "recap" }),
    ).toBe(false);
  });
});

describe("ContextClearedDivider", () => {
  test("renders the label when visible", () => {
    const html = renderToStaticMarkup(<ContextClearedDivider visible />);

    expect(html).toContain("Context cleared");
    expect(html).toContain("data-context-cleared");
  });

  test("renders nothing when hidden", () => {
    expect(renderToStaticMarkup(<ContextClearedDivider visible={false} />)).toBe("");
  });
});

describe("contextTailBoundary and ContextBoundaryDivider", () => {
  test("returns compacted when epoch advanced and a summary is active", () => {
    expect(
      contextTailBoundary([{ sessionEpoch: 0 }], { sessionEpoch: 1, activeSummary: "recap" }),
    ).toBe("compacted");
    expect(contextTailBoundary([{ sessionEpoch: 0 }], { sessionEpoch: 1 })).toBe("cleared");
    expect(contextTailBoundary([{ sessionEpoch: 1 }], { sessionEpoch: 1 })).toBeNull();
  });

  test("renders the compacted divider label", () => {
    const html = renderToStaticMarkup(<ContextBoundaryDivider kind="compacted" />);

    expect(html).toContain("Context compacted");
    expect(html).toContain("data-context-compacted");
  });
});
