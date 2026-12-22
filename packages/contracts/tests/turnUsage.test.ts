import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { TurnUsage } from "../src/thread.ts";

const decode = Schema.decodeUnknownSync(TurnUsage);

describe("TurnUsage", () => {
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

  test("keeps a per-category context breakdown beside the provider's tokens", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 20,
      contextBreakdown: {
        system: 10,
        tools: 4,
        rules: 1,
        skills: 1,
        mcp: 3,
        environment: 1,
        conversation: 2,
        unattributed: 1,
      },
    };
    expect(decode(usage)).toEqual(usage);
  });

  test("rejects a breakdown missing a category", () => {
    expect(() =>
      decode({ inputTokens: 2, outputTokens: 20, contextBreakdown: { system: 10 } }),
    ).toThrow();
  });
});
