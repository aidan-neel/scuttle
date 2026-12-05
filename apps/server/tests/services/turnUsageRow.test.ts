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
});
