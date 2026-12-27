import { describe, expect, test } from "bun:test";
import { ProviderId, TurnId } from "@scuttle/shared/ids";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isClearCommandPrompt } from "@/components/home/ComposerSlashMenu.tsx";
import {
  ContextBoundaryDivider,
  contextTurnBoundary,
  ContextTailDividers,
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

describe("context boundaries", () => {
  const selection = (model: string) => ({
    providerId: ProviderId.make("codex"),
    providerKind: "codex" as const,
    model,
  });
  const first = {
    id: TurnId.make("first"),
    modelSelection: selection("Original"),
    sessionEpoch: 1,
  };
  const next = { id: TurnId.make("next"), modelSelection: selection("Next"), sessionEpoch: 2 };
  const DIVIDER = 'role="status"';
  type Tail = ComponentProps<typeof ContextTailDividers>;
  const renderTail = (thread: Tail["thread"], turns: Tail["turns"] = [first]) =>
    renderToStaticMarkup(<ContextTailDividers turns={turns} thread={thread} providers={[]} />);
  const pending = (model: string) =>
    renderTail({ sessionEpoch: 1, modelSelection: selection(model) });
  const renderTurn = (turn: Tail["turns"][number]) =>
    renderToStaticMarkup(
      <ContextBoundaryDivider
        boundary={contextTurnBoundary(first, turn)}
        providers={[]}
        placement="turn"
      />,
    );

  test("a swap waits for the next send and settles above it", () => {
    expect(pending("Next")).toContain("Handoff pending: Next");
    expect(renderTurn(next)).toContain("Handed off to Next");
    expect(renderTail(next, [first, next])).not.toContain(DIVIDER);
    expect(contextTurnBoundary(next, next)).toBeNull();
  });

  test("a move's own row stands in for the compaction it caused", () => {
    const moved = { ...first, sessionEpoch: 2, activeSummary: "Moved" };
    const tail = (movedSince: boolean) =>
      renderToStaticMarkup(
        <ContextTailDividers
          turns={[first]}
          thread={moved}
          providers={[]}
          movedSince={movedSince}
        />,
      );

    expect(tail(false)).toContain("Context compacted");
    expect(tail(true)).not.toContain(DIVIDER);
  });

  test("the optimistic send replaces pending without flashing a compaction", () => {
    const optimistic = { id: TurnId.make("optimistic:1"), modelSelection: next.modelSelection };
    expect(renderTail(next, [first, optimistic])).not.toContain(DIVIDER);
    expect(renderTurn(optimistic)).toContain("Handed off to Next");
  });

  test("a second swap replaces the target and swapping back cancels", () => {
    expect(pending("Next")).toContain("Handoff pending: Next");
    const html = pending("Third");
    expect(html.match(/Handoff pending/g)).toHaveLength(1);
    expect(html).toContain("Handoff pending: Third");
    expect(html).not.toContain("Next");
    expect(pending("Original")).not.toContain(DIVIDER);
  });

  test("empty threads and effort changes have no boundary", () => {
    expect(renderTail(next, [])).not.toContain(DIVIDER);
    expect(
      renderTail({ ...first, modelSelection: { ...first.modelSelection, effort: "high" } }),
    ).not.toContain(DIVIDER);
  });

  test("switching providers with the same model needs a handoff", () => {
    const modelSelection = { ...first.modelSelection, providerId: ProviderId.make("other") };
    expect(renderTail({ ...first, modelSelection })).toContain("Handoff pending: Original");
  });

  test("real compaction keeps its label before and after sending", () => {
    const compacted = { ...first, sessionEpoch: 2, activeSummary: "recap" };
    expect(renderTail(compacted)).toContain("Context compacted");
    expect(renderTail(compacted)).not.toContain("Handoff pending");
    expect(renderTurn(compacted)).toContain("Context compacted");
    const swapped = renderTail({ ...compacted, modelSelection: next.modelSelection });
    expect(swapped).toContain("Context compacted");
    expect(swapped).toContain("Handoff pending: Next");
  });

  test("a reset without a summary still shows Context cleared", () => {
    const html = renderTail({ ...first, sessionEpoch: 2 });
    expect(html).toContain("Context cleared");
    expect(html).toContain("data-context-cleared");
  });

  test("a compaction's notice stands in the place of the divider it ends in", () => {
    const compacted = { ...first, sessionEpoch: 2, activeSummary: "What happened so far" };
    const notice = { detail: "Summarizing.", since: null, source: "rollover" } as const;
    const html = renderToStaticMarkup(
      <ContextTailDividers turns={[first]} thread={compacted} providers={[]} notice={notice} />,
    );

    expect(html).toContain("data-compacting-banner");
    expect(html).not.toContain("Context compacted");
  });
});
