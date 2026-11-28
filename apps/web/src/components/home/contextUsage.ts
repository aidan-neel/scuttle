import type { TurnUsage } from "@scuttle/contracts";

export type ContextSegmentKey = "system" | "tools" | "conversation";

export interface ContextSegment {
  readonly key: ContextSegmentKey;
  readonly label: string;
  readonly tokens: number;
}

export interface ComposerContextUsage {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly compactAtTokens: number;
  readonly segments: ReadonlyArray<ContextSegment>;
}

interface ContextTurn {
  readonly sessionEpoch?: number;
  readonly status?: string;
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly thinkingText: string;
  readonly activities: ReadonlyArray<{ readonly label: string; readonly detail?: string }>;
  readonly approvals: ReadonlyArray<{
    readonly title: string;
    readonly description?: string;
    readonly command?: string;
  }>;
}

interface EstimateContextUsageInput {
  readonly turns: ReadonlyArray<ContextTurn>;
  readonly systemChars?: number;
  readonly model: string;
  readonly lastUsage?: TurnUsage;
  readonly sessionEpoch?: number;
  readonly activeSummary?: string;
}

const CHARS_PER_TOKEN = 4;
const DEFAULT_SYSTEM_CHARS = 48_000;
const DEFAULT_WINDOW_TOKENS = 200_000;
export const COMPACT_BUDGET_RATIO = 0.8;

const CONTEXT_WINDOWS: ReadonlyArray<{ readonly pattern: RegExp; readonly tokens: number }> = [
  { pattern: /\[1m\]|[-_]1m\b|1m-context/i, tokens: 1_000_000 },
  { pattern: /gemini|gpt-4\.1/i, tokens: 1_000_000 },
  { pattern: /gpt-[56]|codex|\bo[34]\b|\bo[34]-/i, tokens: 400_000 },
  { pattern: /claude|opus|sonnet|haiku/i, tokens: 200_000 },
];

export function contextWindowFor(model: string): number {
  return (
    CONTEXT_WINDOWS.find(({ pattern }) => pattern.test(model))?.tokens ?? DEFAULT_WINDOW_TOKENS
  );
}

const toTokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

function toolChars(turn: ContextTurn): number {
  const activities = turn.activities.reduce(
    (sum, activity) => sum + activity.label.length + (activity.detail?.length ?? 0),
    0,
  );
  const approvals = turn.approvals.reduce(
    (sum, approval) =>
      sum +
      approval.title.length +
      (approval.description?.length ?? 0) +
      (approval.command?.length ?? 0),
    0,
  );
  return activities + approvals;
}

function conversationChars(turn: ContextTurn): number {
  return turn.userMessage.length + turn.assistantMessage.length + turn.thinkingText.length;
}

interface TurnCharCounts {
  readonly tools: number;
  readonly convo: number;
}

interface PrefixTotals {
  readonly firstTurn: ContextTurn;
  readonly count: number;
  readonly sessionEpoch: number | undefined;
  readonly tools: number;
  readonly convo: number;
}

const turnCharCache = new WeakMap<ContextTurn, TurnCharCounts>();
const prefixTotalsCache = new WeakMap<ContextTurn, PrefixTotals>();

function getTurnChars(turn: ContextTurn): TurnCharCounts {
  const cached = turnCharCache.get(turn);
  if (cached !== undefined) return cached;
  const counts: TurnCharCounts = {
    tools: toolChars(turn),
    convo: conversationChars(turn),
  };
  turnCharCache.set(turn, counts);
  return counts;
}

function sumTurns(
  turns: ReadonlyArray<ContextTurn>,
  count: number,
  sessionEpoch: number | undefined,
): TurnCharCounts {
  if (count <= 0) return { tools: 0, convo: 0 };
  const firstTurn = turns[0];
  const lastTurn = turns[count - 1];
  if (firstTurn === undefined || lastTurn === undefined) return { tools: 0, convo: 0 };

  const cached = prefixTotalsCache.get(lastTurn);
  if (
    cached !== undefined &&
    cached.count === count &&
    cached.firstTurn === firstTurn &&
    cached.sessionEpoch === sessionEpoch
  ) {
    return { tools: cached.tools, convo: cached.convo };
  }

  let tools = 0;
  let convo = 0;
  let startIndex = 0;

  if (count > 1) {
    const prevLast = turns[count - 2];
    const prevCached = prevLast !== undefined ? prefixTotalsCache.get(prevLast) : undefined;
    if (
      prevCached !== undefined &&
      prevCached.count === count - 1 &&
      prevCached.firstTurn === firstTurn &&
      prevCached.sessionEpoch === sessionEpoch
    ) {
      tools = prevCached.tools;
      convo = prevCached.convo;
      startIndex = count - 1;
    }
  }

  for (let i = startIndex; i < count; i++) {
    const turn = turns[i];
    if (turn === undefined) continue;
    if (sessionEpoch === undefined || (turn.sessionEpoch ?? 0) === sessionEpoch) {
      const chars = getTurnChars(turn);
      tools += chars.tools;
      convo += chars.convo;
    }
  }

  prefixTotalsCache.set(lastTurn, {
    firstTurn,
    count,
    sessionEpoch,
    tools,
    convo,
  });
  return { tools, convo };
}

interface LastUsageCacheEntry {
  readonly model: string;
  readonly systemChars: number;
  readonly sessionEpoch: number | undefined;
  readonly activeSummary: string | undefined;
  readonly completedCount: number;
  readonly lastCompletedTurn: ContextTurn | undefined;
  readonly result: ComposerContextUsage;
}

const lastUsageCache = new WeakMap<TurnUsage, LastUsageCacheEntry>();

export function estimateContextUsage({
  turns,
  systemChars = DEFAULT_SYSTEM_CHARS,
  model,
  lastUsage,
  sessionEpoch,
  activeSummary,
}: EstimateContextUsageInput): ComposerContextUsage {
  const windowTokens =
    lastUsage?.contextWindowTokens && lastUsage.contextWindowTokens > 0
      ? lastUsage.contextWindowTokens
      : contextWindowFor(model);
  const estSystem = toTokens(systemChars);

  if (lastUsage) {
    const lastTurn = turns[turns.length - 1];
    const hasRunningTail = lastTurn?.status === "running";
    const completedCount = hasRunningTail ? turns.length - 1 : turns.length;
    const lastCompletedTurn = hasRunningTail ? turns[turns.length - 2] : lastTurn;
    const cached = lastUsageCache.get(lastUsage);
    if (
      cached !== undefined &&
      cached.model === model &&
      cached.systemChars === systemChars &&
      cached.sessionEpoch === sessionEpoch &&
      cached.activeSummary === activeSummary &&
      cached.completedCount === completedCount &&
      cached.lastCompletedTurn === lastCompletedTurn
    ) {
      return cached.result;
    }

    const usedTokens =
      lastUsage.inputTokens +
      (lastUsage.cacheReadTokens ?? 0) +
      (lastUsage.cacheCreationTokens ?? 0) +
      lastUsage.outputTokens;
    const systemTokens = usedTokens === 0 ? 0 : Math.min(usedTokens, estSystem);
    const remaining = Math.max(0, usedTokens - systemTokens);
    let toolsTokens = 0;

    if (remaining > 0 && turns.length > 0) {
      const scanCount = hasRunningTail && completedCount > 0 ? completedCount : turns.length;
      const totals = sumTurns(turns, scanCount, sessionEpoch);
      const summaryChars = activeSummary?.trim().length ?? 0;
      const estTools = toTokens(totals.tools);
      const estConversation = toTokens(summaryChars + totals.convo);
      const totalEstimated = estTools + estConversation;
      if (totalEstimated > 0) {
        toolsTokens = Math.min(remaining, Math.round((remaining * estTools) / totalEstimated));
      }
    }

    const conversationTokens = remaining - toolsTokens;
    const result: ComposerContextUsage = {
      usedTokens,
      windowTokens,
      compactAtTokens: Math.round(windowTokens * COMPACT_BUDGET_RATIO),
      segments: [
        { key: "system", label: "System prompt", tokens: systemTokens },
        { key: "tools", label: "Tools & activities", tokens: toolsTokens },
        { key: "conversation", label: "Conversation", tokens: conversationTokens },
      ],
    };
    lastUsageCache.set(lastUsage, {
      model,
      systemChars,
      sessionEpoch,
      activeSummary,
      completedCount,
      lastCompletedTurn,
      result,
    });
    return result;
  }

  const prefixCount = turns.length > 0 ? turns.length - 1 : 0;
  const prefix = sumTurns(turns, prefixCount, sessionEpoch);
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const lastChars =
    lastTurn !== undefined &&
    (sessionEpoch === undefined || (lastTurn.sessionEpoch ?? 0) === sessionEpoch)
      ? getTurnChars(lastTurn)
      : { tools: 0, convo: 0 };
  const summaryChars = activeSummary?.trim().length ?? 0;

  const estTools = toTokens(prefix.tools + lastChars.tools);
  const estConversation = toTokens(summaryChars + prefix.convo + lastChars.convo);

  const segments: ReadonlyArray<ContextSegment> = [
    { key: "system", label: "System prompt", tokens: estSystem },
    { key: "tools", label: "Tools & activities", tokens: estTools },
    { key: "conversation", label: "Conversation", tokens: estConversation },
  ];
  return {
    usedTokens: segments.reduce((sum, segment) => sum + segment.tokens, 0),
    windowTokens,
    compactAtTokens: Math.round(windowTokens * COMPACT_BUDGET_RATIO),
    segments,
  };
}

export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${trimDecimal(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${trimDecimal(tokens / 1_000)}K`;
  return String(tokens);
}

export function compactAtBounds(windowTokens: number): {
  readonly min: number;
  readonly max: number;
  readonly step: number;
} {
  const step = windowTokens >= 1_000_000 ? 25_000 : windowTokens >= 400_000 ? 20_000 : 10_000;
  const min = Math.min(
    windowTokens,
    Math.max(step, Math.round((windowTokens * 0.1) / step) * step),
  );
  return { min, max: windowTokens, step };
}

export function clampCompactAt(tokens: number, windowTokens: number): number {
  const { min, max } = compactAtBounds(windowTokens);
  return Math.min(max, Math.max(min, Math.round(tokens)));
}

export function parseCompactAtInput(raw: string, windowTokens: number): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (cleaned.length === 0) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(k|m|%)?$/i.exec(cleaned);
  if (match === null) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const suffix = match[2]?.toLowerCase();
  const rawTokens =
    suffix === "%"
      ? (windowTokens * numeric) / 100
      : suffix === "m"
        ? numeric * 1_000_000
        : suffix === "k"
          ? numeric * 1_000
          : numeric;
  return clampCompactAt(rawTokens, windowTokens);
}

const trimDecimal = (value: number) => value.toFixed(1).replace(/\.0$/, "");
