import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentRowStatus } from "../../../src/components/shell/AgentRowContent.tsx";
import { BotCueDot } from "../../../src/components/ui/BotCueDot.tsx";
import type { BotIdenticonSize } from "../../../src/components/ui/BotIdenticon.tsx";
import type { AgentActivityStatus } from "../../../src/lib/agentStatus.ts";
import { BOT_MOODS, type BotMood } from "../../../src/lib/botMood.ts";

const UPDATED = new Date(Date.now() - 5 * 60_000).toISOString();

const statusFor = (mood: BotMood): AgentActivityStatus => {
  switch (mood) {
    case "waiting":
      return { kind: "needs-input", needsYou: 2 };
    case "error":
      return { kind: "error" };
    case "thinking":
    case "working":
    case "streaming":
    case "compacting":
      return { kind: "working", activeDelegations: 0 };
    default:
      return { kind: "idle" };
  }
};

const render = (mood: BotMood) =>
  renderToStaticMarkup(<AgentRowStatus mood={mood} status={statusFor(mood)} updatedAt={UPDATED} />);

describe("AgentRowStatus", () => {
  test("labels every state in words with its own tone", () => {
    expect(render("working")).toContain("Working");
    expect(render("working")).toContain("text-input");
    expect(render("compacting")).toContain("Compacting");
    expect(render("waiting")).toContain("Needs you · 2");
    expect(render("waiting")).toContain("text-attention");
    expect(render("error")).toContain("Error");
    expect(render("error")).toContain("text-danger");
    expect(render("happy")).toContain("Done");
    expect(render("happy")).toContain("text-success");
    expect(render("offline")).toContain("Offline");
    expect(render("idle")).toContain("5m");
    expect(render("idle")).not.toContain("data-row-status");
  });

  test("keeps needs-you amber and errors red so the two never read alike", () => {
    expect(render("waiting")).not.toContain("text-danger");
    expect(render("error")).not.toContain("text-attention");
  });

  test("tells compaction apart from ordinary work", () => {
    expect(render("compacting")).not.toContain("Working");
    expect(render("compacting")).toContain('data-row-status="compacting"');
    expect(render("thinking")).toContain('data-row-status="busy"');
  });

  test("renders a label for every mood", () => {
    for (const mood of BOT_MOODS) {
      expect(render(mood).length).toBeGreaterThan(0);
    }
  });
});

describe("BotCueDot", () => {
  test("scales the badge and its ring with the face size", () => {
    const sizes: ReadonlyArray<BotIdenticonSize> = ["sm", "row", "md", "lg", "xl"];
    const dots = sizes.map((size) => renderToStaticMarkup(<BotCueDot cue="danger" size={size} />));

    expect(new Set(dots).size).toBe(4);
    expect(dots[0]).toContain("size-1.5");
    expect(dots[3]).toContain("size-2.5");
    for (const dot of dots) {
      expect(dot).toContain('aria-hidden="true"');
      expect(dot).toContain("bg-danger");
    }
  });

  test("draws offline as a hollow ring rather than a filled dot", () => {
    const dot = renderToStaticMarkup(<BotCueDot cue="offline" size="lg" />);

    expect(dot).toContain("bg-chrome");
    expect(dot).toContain("inset_0_0_0_1.5px");
  });
});
