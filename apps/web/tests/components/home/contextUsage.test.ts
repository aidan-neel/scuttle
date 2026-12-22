/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { contextWindowFor } from "@scuttle/contracts";
import {
  clampCompactAt,
  compactAtBounds,
  estimateContextUsage,
  formatTokens,
  parseCompactAtInput,
} from "../../../src/components/home/contextUsage.ts";

const turn = (userMessage: string, assistantMessage: string, detail: string) => ({
  modelSelection: { model: "claude-sonnet-4-5" },
  userMessage,
  assistantMessage,
  thinkingText: "",
  activities: [{ kind: "file" as const, label: "Read", detail }],
  approvals: [],
});

describe("estimateContextUsage", () => {
  test("splits tokens into system, tools, and conversation at four chars per token", () => {
    const usage = estimateContextUsage({
      turns: [turn("a".repeat(400), "b".repeat(400), "c".repeat(396))],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
    });
    expect(usage.segments.map((s) => [s.key, s.tokens])).toEqual([
      ["system", 1_000],
      ["tools", 100],
      ["conversation", 200],
    ]);
    expect(usage.usedTokens).toBe(1_300);
    expect(usage.windowTokens).toBe(200_000);
    expect(usage.compactAtTokens).toBe(160_000);
  });

  test("counts only the system prompt for a thread with no turns", () => {
    const usage = estimateContextUsage({ turns: [], systemChars: 8, model: "x" });
    expect(usage.usedTokens).toBe(2);
  });

  test("prefers real lastUsage tokens and contextWindowTokens when present", () => {
    const usage = estimateContextUsage({
      turns: [turn("a".repeat(400), "b".repeat(400), "c".repeat(396))],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      lastUsage: {
        inputTokens: 10_000,
        outputTokens: 2_000,
        cacheReadTokens: 35_000,
        cacheCreationTokens: 3_000,
        contextWindowTokens: 1_000_000,
      },
    });
    expect(usage.usedTokens).toBe(50_000);
    expect(usage.windowTokens).toBe(1_000_000);
    expect(usage.compactAtTokens).toBe(400_000);
    expect(usage.segments.find((s) => s.key === "tools")?.tokens).toBeGreaterThan(0);
    expect(usage.segments.reduce((sum, s) => sum + s.tokens, 0)).toBe(50_000);
  });

  test("keeps the reported window and the measured overhead after a compact clears usage", () => {
    const beforeCompact = {
      ...turn("a".repeat(4_000), "b".repeat(4_000), ""),
      activities: [],
      modelSelection: { model: "claude-opus-5-5" },
      sessionEpoch: 0,
      status: "completed",
      usage: { inputTokens: 31_700, outputTokens: 2_000, contextWindowTokens: 1_000_000 },
    };
    const interrupted = {
      ...beforeCompact,
      status: "interrupted",
      usage: { inputTokens: 0, outputTokens: 40 },
    };
    const laterInSession = {
      ...beforeCompact,
      usage: { inputTokens: 40_000, outputTokens: 2_000, contextWindowTokens: 1_000_000 },
    };
    const hugeUnsentDetail = {
      ...beforeCompact,
      activities: [{ kind: "file" as const, label: "Diff", detail: "d".repeat(400_000) }],
    };
    const usage = estimateContextUsage({
      turns: [beforeCompact, interrupted, laterInSession, hugeUnsentDetail],
      model: "claude-opus-5-5",
      sessionEpoch: 1,
      activeSummary: "s".repeat(2_000),
    });
    expect(usage.windowTokens).toBe(1_000_000);
    expect(usage.compactAtTokens).toBe(400_000);
    expect(usage.segments.find((s) => s.key === "system")?.tokens).toBe(31_700);
    expect(usage.usedTokens).toBe(32_200);
  });

  test("uses the switched-to model's window and overhead, not the previous model's", () => {
    const opusTurn = {
      ...turn("a".repeat(400), "b".repeat(400), ""),
      modelSelection: { model: "claude-opus-5-5" },
      sessionEpoch: 0,
      status: "completed",
      usage: { inputTokens: 60_000, outputTokens: 1_000, contextWindowTokens: 1_000_000 },
    };
    const usage = estimateContextUsage({
      turns: [opusTurn],
      systemChars: 4_000,
      model: "claude-haiku-4-5",
      sessionEpoch: 1,
    });
    expect(usage.windowTokens).toBe(200_000);
    expect(usage.segments.find((s) => s.key === "system")?.tokens).toBe(1_000);
  });

  test("scopes fallback char estimation to active sessionEpoch plus activeSummary", () => {
    const oldTurn = { ...turn("old ".repeat(200), "old ".repeat(200), ""), sessionEpoch: 0 };
    const newTurn = {
      ...turn("a".repeat(400), "b".repeat(400), ""),
      activities: [],
      sessionEpoch: 1,
    };
    const usage = estimateContextUsage({
      turns: [oldTurn, newTurn],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      sessionEpoch: 1,
      activeSummary: "s".repeat(400),
    });
    expect(usage.segments.find((s) => s.key === "system")?.tokens).toBe(1_000);
    expect(usage.segments.find((s) => s.key === "conversation")?.tokens).toBe(300);
    expect(usage.usedTokens).toBe(1_300);
  });

  test("caches proportional tools split in O(1) across streaming deltas on a running turn", () => {
    const lastUsage = { inputTokens: 1_500, outputTokens: 500 };
    const completedTurn = {
      ...turn("a".repeat(400), "b".repeat(400), "c".repeat(396)),
      status: "completed",
    };
    const runningTurn = {
      ...turn("next", "streaming", ""),
      status: "running",
    };
    const initial = estimateContextUsage({
      turns: [completedTurn, runningTurn],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      lastUsage,
    });
    expect(initial.usedTokens).toBe(2_000);
    expect(initial.segments.find((s) => s.key === "tools")?.tokens).toBe(333);
    expect(initial.segments.find((s) => s.key === "conversation")?.tokens).toBe(667);

    const poisonedStreamingTurn = {
      status: "running",
      get modelSelection(): { readonly model: string } {
        throw new Error("should not scan streaming modelSelection on cached lastUsage");
      },
      get userMessage(): string {
        throw new Error("should not scan streaming userMessage on cached lastUsage");
      },
      get assistantMessage(): string {
        throw new Error("should not scan streaming assistantMessage on cached lastUsage");
      },
      get thinkingText(): string {
        throw new Error("should not scan streaming thinkingText on cached lastUsage");
      },
      get activities(): ReadonlyArray<{ readonly kind: "tool"; readonly label: string }> {
        throw new Error("should not scan streaming activities on cached lastUsage");
      },
      get approvals(): ReadonlyArray<{ readonly title: string }> {
        throw new Error("should not scan streaming approvals on cached lastUsage");
      },
    };
    const duringStream = estimateContextUsage({
      turns: [completedTurn, poisonedStreamingTurn],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      lastUsage,
    });
    expect(duringStream).toBe(initial);
  });

  test("caches per-turn char counts without stale totals when an interior turn is replaced", () => {
    const completedA = {
      ...turn("a".repeat(400), "b".repeat(400), "c".repeat(396)),
      sessionEpoch: 0,
      status: "completed",
    };
    const completedB = {
      ...turn("d".repeat(400), "e".repeat(400), "f".repeat(396)),
      sessionEpoch: 1,
      status: "completed",
    };

    const delta1 = estimateContextUsage({
      turns: [
        completedA,
        completedB,
        { ...turn("u1", "x".repeat(40), ""), sessionEpoch: 1, status: "running" },
      ],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
    });
    expect(delta1.segments.find((s) => s.key === "tools")?.tokens).toBe(201);
    expect(delta1.segments.find((s) => s.key === "conversation")?.tokens).toBe(411);

    // Replacing an interior turn immediately updates token totals instead of serving stale cached prefix sums.
    const replacedB = {
      ...turn("d".repeat(800), "e".repeat(800), "f".repeat(796)),
      sessionEpoch: 1,
      status: "completed",
    };
    const afterInteriorReplace = estimateContextUsage({
      turns: [
        completedA,
        replacedB,
        { ...turn("u1", "x".repeat(400), ""), sessionEpoch: 1, status: "running" },
      ],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
    });
    expect(afterInteriorReplace.segments.find((s) => s.key === "tools")?.tokens).toBe(301);
    expect(afterInteriorReplace.segments.find((s) => s.key === "conversation")?.tokens).toBe(701);

    // Reusing cached turn references hits turnCharCache rather than re-reading turn fields.
    let readCount = 0;
    const trackedCompleted = {
      modelSelection: { model: "claude-sonnet-4-5" },
      sessionEpoch: 0,
      status: "completed",
      get userMessage(): string {
        readCount += 1;
        return "a".repeat(400);
      },
      assistantMessage: "b".repeat(400),
      thinkingText: "",
      activities: [],
      approvals: [],
    };
    estimateContextUsage({
      turns: [trackedCompleted, { ...turn("u1", "x".repeat(40), ""), status: "running" }],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
    });
    estimateContextUsage({
      turns: [trackedCompleted, { ...turn("u1", "x".repeat(80), ""), status: "running" }],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
    });
    expect(readCount).toBe(1);

    // Changing sessionEpoch scopes totals cleanly.
    const epochScoped = estimateContextUsage({
      turns: [
        completedA,
        completedB,
        { ...turn("u1", "x".repeat(400), ""), sessionEpoch: 1, status: "running" },
      ],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      sessionEpoch: 1,
    });
    expect(epochScoped.segments.find((s) => s.key === "tools")?.tokens).toBe(101);
    expect(epochScoped.segments.find((s) => s.key === "conversation")?.tokens).toBe(301);
  });
});

describe("estimateContextUsage after a rewind leaves only a tool turn", () => {
  const toolTurn = {
    ...turn("Append the line turn1-edit to a.txt using a shell command.", "DONE", ""),
    activities: [{ kind: "command" as const, label: "Ran", detail: "echo turn1-edit >> a.txt" }],
    modelSelection: { model: "claude-opus-5-5" },
    sessionEpoch: 0,
    status: "completed",
  };
  const lastRequest = {
    inputTokens: 2,
    outputTokens: 120,
    cacheReadTokens: 33_700,
    cacheCreationTokens: 14_539,
    contextWindowTokens: 1_000_000,
  };
  const systemTokens = (usage: ReturnType<typeof estimateContextUsage>) =>
    usage.segments.find((s) => s.key === "system")?.tokens;

  test("learns the overhead from the turn's first request, not its tool-laden last one", () => {
    const usage = estimateContextUsage({
      turns: [{ ...toolTurn, usage: { ...lastRequest, startContextTokens: 33_713 } }],
      model: "claude-opus-5-5",
      sessionEpoch: 1,
    });
    expect(systemTokens(usage)).toBe(33_698);
    expect(usage.usedTokens).toBeLessThan(34_000);
  });

  test("does not learn overhead from a stored tool turn that predates the first-request figure", () => {
    const usage = estimateContextUsage({
      turns: [{ ...toolTurn, usage: lastRequest }],
      systemChars: 4_000,
      model: "claude-opus-5-5",
      sessionEpoch: 1,
    });
    expect(systemTokens(usage)).toBe(1_000);
  });

  test("still learns overhead from a stored turn whose only activity is thinking", () => {
    const usage = estimateContextUsage({
      turns: [
        {
          ...toolTurn,
          activities: [{ kind: "thinking" as const, label: "Thought" }],
          usage: { inputTokens: 2, outputTokens: 20, cacheReadTokens: 33_700 },
        },
      ],
      systemChars: 4_000,
      model: "claude-opus-5-5",
      sessionEpoch: 1,
    });
    expect(systemTokens(usage)).toBe(33_704);
  });
});

describe("contextWindowFor", () => {
  test("matches model families by substring, including upstream-prefixed slugs and gpt-6", () => {
    expect(contextWindowFor("claude-opus-4-5[1m]")).toBe(1_000_000);
    expect(contextWindowFor("openai/gpt-5-codex")).toBe(400_000);
    expect(contextWindowFor("openai/gpt-6-codex")).toBe(400_000);
    expect(contextWindowFor("google/gemini-2.5-pro")).toBe(1_000_000);
    expect(contextWindowFor("anthropic/claude-sonnet-4")).toBe(200_000);
    expect(contextWindowFor("unknown-model")).toBe(200_000);
  });
});

describe("formatTokens", () => {
  test("abbreviates thousands and millions with one trimmed decimal", () => {
    expect(formatTokens(681)).toBe("681");
    expect(formatTokens(13_600)).toBe("13.6K");
    expect(formatTokens(279_700)).toBe("279.7K");
    expect(formatTokens(400_000)).toBe("400K");
    expect(formatTokens(1_000_000)).toBe("1M");
  });
});

describe("parseCompactAtInput", () => {
  test("parses K, M, raw integers, and percentages clamped to window bounds", () => {
    expect(parseCompactAtInput("120K", 200_000)).toBe(120_000);
    expect(parseCompactAtInput("400k", 1_000_000)).toBe(400_000);
    expect(parseCompactAtInput("0.5M", 1_000_000)).toBe(500_000);
    expect(parseCompactAtInput("150,000", 200_000)).toBe(150_000);
    expect(parseCompactAtInput("60%", 200_000)).toBe(120_000);
    expect(parseCompactAtInput("999M", 200_000)).toBe(160_000);
    expect(parseCompactAtInput("1k", 200_000)).toBe(compactAtBounds(200_000).min);
    expect(clampCompactAt(500_000, 200_000)).toBe(160_000);
    expect(parseCompactAtInput("nope", 200_000)).toBeNull();
    expect(parseCompactAtInput("", 200_000)).toBeNull();
  });

  test("accepts the 400K default on windows whose tenth is larger", () => {
    expect(compactAtBounds(5_000_000).min).toBeLessThanOrEqual(400_000);
    expect(parseCompactAtInput("400,000", 5_000_000)).toBe(400_000);
  });
});

describe("estimateContextUsage with a server breakdown", () => {
  const contextBreakdown = {
    system: 30_000,
    tools: 6_500,
    rules: 1_200,
    skills: 800,
    mcp: 2_500,
    environment: 900,
    conversation: 100,
    unattributed: 0,
  };
  const lastUsage = {
    inputTokens: 2,
    outputTokens: 100,
    cacheReadTokens: 41_898,
    contextBreakdown,
  };

  test("builds all eight segments from the breakdown without guessing a system size", () => {
    const usage = estimateContextUsage({
      turns: [turn("a".repeat(40_000), "b", "c")],
      systemChars: 192_000,
      model: "claude-sonnet-5-5",
      lastUsage,
    });

    expect(usage.segments.map((s) => [s.key, s.tokens])).toEqual([
      ["system", 30_000],
      ["tools", 6_500],
      ["rules", 1_200],
      ["skills", 800],
      ["mcp", 2_500],
      ["environment", 900],
      ["conversation", 100],
      ["unattributed", 0],
    ]);
    expect(usage.usedTokens).toBe(42_000);
  });

  test("returns the same usage object for the same lastUsage so memoized consumers hold", () => {
    const input = { turns: [], model: "claude-sonnet-5-5", lastUsage };

    expect(estimateContextUsage(input)).toBe(estimateContextUsage(input));
  });

  test("keeps the three estimated segments for usage without a breakdown", () => {
    const usage = estimateContextUsage({
      turns: [turn("a".repeat(400), "b".repeat(400), "c".repeat(396))],
      systemChars: 4_000,
      model: "claude-sonnet-4-5",
      lastUsage: { inputTokens: 10_000, outputTokens: 2_000 },
    });

    expect(usage.segments.map((s) => s.key)).toEqual(["system", "tools", "conversation"]);
  });
});
