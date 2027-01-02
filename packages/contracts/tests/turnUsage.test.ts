import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { TurnUsage } from "../src/turnUsage.ts";

const decode = Schema.decodeUnknownSync(TurnUsage);
const legacyBreakdown = {
  system: 10,
  tools: 4,
  rules: 1,
  skills: 1,
  mcp: 3,
  environment: 1,
  conversation: 2,
};

describe("TurnUsage", () => {
  test("preserves occupancy and explicit zero cache reads independently", () => {
    const context = { contextTokens: 1234, inputTokens: 0, outputTokens: 0 };
    expect(decode(context)).toEqual(context);
    expect(decode({ inputTokens: 12, outputTokens: 3, cacheReadTokens: 0 }).cacheReadTokens).toBe(
      0,
    );
  });
  test("keeps a tool turn's first-request context beside its last request's tokens", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 107,
      cacheReadTokens: 45_717,
      cacheCreationTokens: 16_084,
      startContextTokens: 45_719,
    };
    expect(decode(usage)).toEqual(usage);
  });

  test("decodes usage stored before the first-request context was recorded", () => {
    expect(decode({ inputTokens: 2, outputTokens: 20 })).toEqual({
      inputTokens: 2,
      outputTokens: 20,
    });
  });

  test("moves legacy system tokens to unattributed and writes all eight categories", () => {
    const usage = decode({ inputTokens: 2, outputTokens: 20, contextBreakdown: legacyBreakdown });
    const expected = { ...legacyBreakdown, system: 0, unattributed: 10 };
    expect(usage.contextBreakdown).toEqual(expected);
    expect(Schema.encodeSync(TurnUsage)(usage).contextBreakdown).toEqual(expected);
  });

  test("round-trips a current breakdown beside the provider's tokens", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 20,
      contextBreakdown: { ...legacyBreakdown, unattributed: 1 },
    };
    expect(decode(usage)).toEqual(usage);
    expect(Schema.encodeSync(TurnUsage)(decode(usage))).toEqual(usage);
  });

  test("rejects a nonnumeric unattributed count", () => {
    const contextBreakdown = { ...legacyBreakdown, unattributed: "1" };
    expect(() => decode({ inputTokens: 2, outputTokens: 20, contextBreakdown })).toThrow();
  });

  test("rejects a breakdown missing a category", () => {
    expect(() =>
      decode({ inputTokens: 2, outputTokens: 20, contextBreakdown: { system: 10 } }),
    ).toThrow();
  });
});
