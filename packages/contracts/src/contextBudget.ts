import type { TurnUsage } from "./turnUsage.ts";

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
export const COMPACT_BUDGET_RATIO = 0.8;
export const DEFAULT_COMPACT_AT_TOKENS = 400_000;

const CONTEXT_WINDOWS: ReadonlyArray<{ readonly pattern: RegExp; readonly tokens: number }> = [
  { pattern: /\[1m\]|[-_]1m\b|1m-context/i, tokens: 1_000_000 },
  { pattern: /gemini|gpt-4\.1/i, tokens: 1_000_000 },
  { pattern: /gpt-[56]|codex|\bo[34]\b|\bo[34]-/i, tokens: 400_000 },
  { pattern: /fable|mythos|(?:opus|sonnet|haiku)-(?:[5-9]|4[-.][6-9])(?!\d)/i, tokens: 1_000_000 },
  { pattern: /claude|opus|sonnet|haiku/i, tokens: 200_000 },
];

export const contextWindowFor = (model: string): number =>
  CONTEXT_WINDOWS.find(({ pattern }) => pattern.test(model))?.tokens ??
  DEFAULT_CONTEXT_WINDOW_TOKENS;

/** A past turn: the model it ran on and the usage its provider reported. */
export interface ContextWindowEvidence {
  readonly modelSelection: { readonly model: string };
  readonly usage?: TurnUsage | undefined;
}

const reportedWindow = (usage: TurnUsage | undefined): number | undefined =>
  usage?.contextWindowTokens !== undefined && usage.contextWindowTokens > 0
    ? usage.contextWindowTokens
    : undefined;

const lastReportedWindow = (
  model: string,
  turns: ReadonlyArray<ContextWindowEvidence>,
): number | undefined => {
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    if (turn === undefined || turn.modelSelection.model !== model) continue;
    const window = reportedWindow(turn.usage);
    if (window !== undefined) return window;
  }

  return undefined;
};

/**
 * The window a session runs in: what the provider reported for the live session, else what it
 * last reported for this model in the thread (sessions reset on compact, rewind, and model
 * switches), else a guess from the model id.
 */
export const sessionWindowTokens = (
  model: string,
  lastUsage: TurnUsage | undefined,
  turns: ReadonlyArray<ContextWindowEvidence>,
): number =>
  reportedWindow(lastUsage) ?? lastReportedWindow(model, turns) ?? contextWindowFor(model);

/** Tokens the session's latest model call held, which is how full its context is. */
export const contextOccupancyTokens = (usage: TurnUsage): number =>
  usage.contextTokens ??
  usage.inputTokens +
    (usage.cacheReadTokens ?? 0) +
    (usage.cacheCreationTokens ?? 0) +
    usage.outputTokens;

/** The most a session may fill before compacting: a turn's own growth needs the rest. */
export const maxCompactAtTokens = (windowTokens: number): number =>
  Math.floor(windowTokens * COMPACT_BUDGET_RATIO);

export const defaultCompactAtTokens = (windowTokens: number): number =>
  Math.min(DEFAULT_COMPACT_AT_TOKENS, maxCompactAtTokens(windowTokens));

/** The budget a session compacts at: the configured one, never past 80% of the window. */
export const effectiveCompactAtTokens = (
  configuredTokens: number | undefined,
  windowTokens: number,
): number =>
  Math.min(
    configuredTokens ?? defaultCompactAtTokens(windowTokens),
    maxCompactAtTokens(windowTokens),
  );
