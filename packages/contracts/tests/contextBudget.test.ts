import { describe, expect, test } from "bun:test";
import {
  contextWindowFor,
  defaultCompactAtTokens,
  sessionWindowTokens,
} from "../src/contextBudget.ts";

const reported = (model: string, contextWindowTokens?: number) => ({
  modelSelection: { model },
  usage: {
    inputTokens: 30_000,
    outputTokens: 1_000,
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
  },
});

describe("contextWindowFor", () => {
  test("knows the 1M window of Claude 4.6 and later models", () => {
    for (const model of [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
      "claude-opus-5",
      "claude-opus-4-6",
      "claude-sonnet-4-6",
      "us.anthropic.claude-opus-4-8-v1",
    ]) {
      expect(contextWindowFor(model)).toBe(1_000_000);
    }
  });

  test("keeps the 200K window for older Claude models", () => {
    for (const model of [
      "claude-haiku-4-5",
      "claude-opus-4-5",
      "claude-sonnet-4-5-20250929",
      "claude-3-5-sonnet-20241022",
      "anthropic/claude-sonnet-4",
    ]) {
      expect(contextWindowFor(model)).toBe(200_000);
    }
  });
});

describe("sessionWindowTokens", () => {
  test("uses the live session's reported window first", () => {
    const lastUsage = { inputTokens: 1, outputTokens: 1, contextWindowTokens: 300_000 };
    expect(
      sessionWindowTokens("claude-opus-5-5", lastUsage, [reported("claude-opus-5-5", 1)]),
    ).toBe(300_000);
  });

  test("keeps the window the provider last reported for the model after a compact or rewind clears usage", () => {
    const turns = [reported("acme-large", 500_000), reported("acme-large", 600_000)];
    expect(sessionWindowTokens("acme-large", undefined, turns)).toBe(600_000);
  });

  test("falls back to earlier reports when the latest turn has no window", () => {
    const turns = [reported("acme-large", 500_000), reported("acme-large")];
    const midRunUsage = { inputTokens: 1, outputTokens: 1 };
    expect(sessionWindowTokens("acme-large", midRunUsage, turns)).toBe(500_000);
  });

  test("does not carry a larger model's window over to a model switched to", () => {
    const turns = [reported("claude-opus-5-5", 1_000_000)];
    expect(sessionWindowTokens("claude-haiku-4-5", undefined, turns)).toBe(200_000);
  });
});

describe("defaultCompactAtTokens", () => {
  test("compacts at 400K on windows large enough to hold it", () => {
    expect(defaultCompactAtTokens(1_000_000)).toBe(400_000);
    expect(defaultCompactAtTokens(2_000_000)).toBe(400_000);
  });

  test("falls back to 80% of a window smaller than 500K", () => {
    expect(defaultCompactAtTokens(400_000)).toBe(320_000);
    expect(defaultCompactAtTokens(200_000)).toBe(160_000);
  });
});
