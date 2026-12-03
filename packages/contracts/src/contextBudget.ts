import type { TurnUsage } from "./thread.ts";

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
export const COMPACT_BUDGET_RATIO = 0.8;

const CONTEXT_WINDOWS: ReadonlyArray<{ readonly pattern: RegExp; readonly tokens: number }> = [
  { pattern: /\[1m\]|[-_]1m\b|1m-context/i, tokens: 1_000_000 },
  { pattern: /gemini|gpt-4\.1/i, tokens: 1_000_000 },
  { pattern: /gpt-[56]|codex|\bo[34]\b|\bo[34]-/i, tokens: 400_000 },
  { pattern: /claude|opus|sonnet|haiku/i, tokens: 200_000 },
];

export const contextWindowFor = (model: string): number =>
  CONTEXT_WINDOWS.find(({ pattern }) => pattern.test(model))?.tokens ??
  DEFAULT_CONTEXT_WINDOW_TOKENS;

/** The window a session runs in: what the provider reported, else a guess from the model id. */
export const sessionWindowTokens = (model: string, lastUsage: TurnUsage | undefined): number =>
  lastUsage?.contextWindowTokens && lastUsage.contextWindowTokens > 0
    ? lastUsage.contextWindowTokens
    : contextWindowFor(model);

/** Tokens the session's latest model call held, which is how full its context is. */
export const contextOccupancyTokens = (usage: TurnUsage): number =>
  usage.inputTokens +
  (usage.cacheReadTokens ?? 0) +
  (usage.cacheCreationTokens ?? 0) +
  usage.outputTokens;

export const defaultCompactAtTokens = (windowTokens: number): number =>
  Math.round(windowTokens * COMPACT_BUDGET_RATIO);
