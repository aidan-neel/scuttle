import { describe, expect, it } from "bun:test";
import { parseTurnUsage } from "../../src/services/rowDecoders.ts";

describe("parseTurnUsage", () => {
  it("keeps the first-request context stored with a tool turn's usage", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 107,
      cacheReadTokens: 45_717,
      cacheCreationTokens: 16_084,
      contextWindowTokens: 1_000_000,
      startContextTokens: 45_719,
    };
    expect(parseTurnUsage(JSON.stringify(usage))).toEqual(usage);
  });

  it("rejects a first-request context that is not a number", () => {
    expect(
      parseTurnUsage(JSON.stringify({ inputTokens: 2, outputTokens: 1, startContextTokens: "x" })),
    ).toBeUndefined();
  });

  it("round-trips a context breakdown stored with a turn's usage", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 107,
      cacheReadTokens: 45_717,
      contextBreakdown: {
        system: 30_000,
        tools: 9_000,
        rules: 500,
        skills: 200,
        mcp: 4_000,
        environment: 300,
        conversation: 1_826,
        unattributed: 300,
      },
    };
    expect(parseTurnUsage(JSON.stringify(usage))).toEqual(usage);
  });

  it("keeps the mixed legacy system bucket only as unattributed context", () => {
    const contextBreakdown = {
      system: 162_000,
      tools: 0,
      rules: 2_000,
      skills: 0,
      mcp: 3_000,
      environment: 0,
      conversation: 4_000,
    };
    const usage = parseTurnUsage(
      JSON.stringify({ inputTokens: 170_500, outputTokens: 500, contextBreakdown }),
    );
    expect(usage?.contextBreakdown).toEqual({
      ...contextBreakdown,
      system: 0,
      unattributed: 162_000,
    });
  });

  it("reads usage stored without a breakdown as usage without one", () => {
    const parsed = parseTurnUsage(JSON.stringify({ inputTokens: 2, outputTokens: 1 }));
    expect(parsed).toEqual({ inputTokens: 2, outputTokens: 1 });
    expect(parsed).not.toHaveProperty("contextBreakdown");
  });

  it("drops a malformed or negative breakdown and keeps the rest of the usage", () => {
    const base = { inputTokens: 2, outputTokens: 1 };
    const full = {
      system: 1,
      tools: 1,
      rules: 1,
      skills: 1,
      mcp: 1,
      environment: 1,
      conversation: 1,
    };
    for (const contextBreakdown of [
      { ...full, mcp: -1 },
      { ...full, unattributed: -1 },
      { system: 1 },
      "x",
      { ...full, tools: "1" },
    ]) {
      expect(parseTurnUsage(JSON.stringify({ ...base, contextBreakdown }))).toEqual(base);
    }
  });
});
