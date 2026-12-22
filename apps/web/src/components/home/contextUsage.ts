import {
  type ActivityKind,
  type ContextWindowEvidence,
  charsToTokens,
  CONTEXT_BREAKDOWN_KEYS,
  type ContextBreakdown,
  type ContextBreakdownKey,
  contextOccupancyTokens,
  DEFAULT_SYSTEM_CHARS,
  defaultCompactAtTokens,
  maxCompactAtTokens,
  sessionWindowTokens,
  turnConversationChars,
  turnToolChars,
  type TurnUsage,
} from "@scuttle/contracts";

export type ContextSegmentKey = ContextBreakdownKey;

const SEGMENT_LABEL: Record<ContextSegmentKey, string> = {
  system: "System prompt",
  tools: "Tools & activities",
  rules: "Rules",
  skills: "Skills",
  mcp: "MCP tools",
  environment: "Environment",
  conversation: "Conversation",
  unattributed: "Unattributed",
};

interface ContextSegment {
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

interface ContextTurn extends ContextWindowEvidence {
  readonly sessionEpoch?: number;
  readonly status?: string;
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly thinkingText: string;
  readonly activities: ReadonlyArray<{
    readonly kind: ActivityKind;
    readonly label: string;
    readonly detail?: string;
  }>;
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
  readonly lastUsage?: TurnUsage | undefined;
  readonly sessionEpoch?: number | undefined;
  readonly activeSummary?: string | undefined;
}

interface TurnCharCounts {
  readonly tools: number;
  readonly convo: number;
}

const turnCharCache = new WeakMap<ContextTurn, TurnCharCounts>();

function getTurnChars(turn: ContextTurn): TurnCharCounts {
  const cached = turnCharCache.get(turn);
  if (cached !== undefined) return cached;
  const counts: TurnCharCounts = {
    tools: turnToolChars(turn),
    convo: turnConversationChars(turn),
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
  let tools = 0;
  let convo = 0;
  for (let i = 0; i < count; i++) {
    const turn = turns[i];
    if (turn === undefined) continue;
    if (sessionEpoch === undefined || (turn.sessionEpoch ?? 0) === sessionEpoch) {
      const chars = getTurnChars(turn);
      tools += chars.tools;
      convo += chars.convo;
    }
  }
  return { tools, convo };
}

const ranTools = (turn: ContextTurn) =>
  turn.approvals.length > 0 || turn.activities.some((activity) => activity.kind !== "thinking");

// Tool output joins only a turn's later requests, and the char count never sees it, so a stored
// tool turn without the first-request figure cannot measure the overhead.
function fixedContextTokens(turn: ContextTurn, usage: TurnUsage): number | undefined {
  if (usage.startContextTokens !== undefined) {
    return usage.startContextTokens - charsToTokens(turn.userMessage.length);
  }
  if (ranTools(turn)) return undefined;
  const chars = getTurnChars(turn);

  return contextOccupancyTokens(usage) - charsToTokens(chars.tools + chars.convo);
}

// The provider's smallest measured context for this model, minus that turn's own content, is
// the fixed system and tool-definition overhead a fresh session starts with. Values under the
// static system estimate come from content the char count saw but the prompt did not.
function systemOverheadTokens(
  turns: ReadonlyArray<ContextTurn>,
  model: string,
  estSystem: number,
): number {
  let overhead: number | undefined;
  for (const turn of turns) {
    if (turn.status !== "completed" || turn.usage === undefined) continue;
    if (turn.modelSelection.model !== model) continue;
    const fixed = fixedContextTokens(turn, turn.usage);
    if (fixed === undefined || fixed < estSystem) continue;
    overhead = overhead === undefined ? fixed : Math.min(overhead, fixed);
  }

  return overhead ?? estSystem;
}

const breakdownSegments = (breakdown: ContextBreakdown): ReadonlyArray<ContextSegment> =>
  CONTEXT_BREAKDOWN_KEYS.map((key) => ({
    key,
    label: SEGMENT_LABEL[key],
    tokens: breakdown[key],
  }));

// Turns stored before the server reported a breakdown: a guess from the char counts.
function legacyUsageSegments(input: {
  readonly turns: ReadonlyArray<ContextTurn>;
  readonly model: string;
  readonly estSystem: number;
  readonly usedTokens: number;
  readonly scanCount: number;
  readonly sessionEpoch: number | undefined;
  readonly activeSummary: string | undefined;
}): ReadonlyArray<ContextSegment> {
  const { turns, usedTokens } = input;
  const baseSystem = systemOverheadTokens(turns, input.model, input.estSystem);
  const systemTokens = usedTokens === 0 ? 0 : Math.min(usedTokens, baseSystem);
  const remaining = Math.max(0, usedTokens - systemTokens);
  let toolsTokens = 0;

  if (remaining > 0 && turns.length > 0) {
    const totals = sumTurns(turns, input.scanCount, input.sessionEpoch);
    const summaryChars = input.activeSummary?.trim().length ?? 0;
    const estTools = charsToTokens(totals.tools);
    const estConversation = charsToTokens(summaryChars + totals.convo);
    const totalEstimated = estTools + estConversation;
    if (totalEstimated > 0) {
      toolsTokens = Math.min(remaining, Math.round((remaining * estTools) / totalEstimated));
    }
  }

  return [
    { key: "system", label: SEGMENT_LABEL.system, tokens: systemTokens },
    { key: "tools", label: SEGMENT_LABEL.tools, tokens: toolsTokens },
    { key: "conversation", label: SEGMENT_LABEL.conversation, tokens: remaining - toolsTokens },
  ];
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
  const estSystem = charsToTokens(systemChars);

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

    const windowTokens = sessionWindowTokens(model, lastUsage, turns);
    const usedTokens = contextOccupancyTokens(lastUsage);
    const result: ComposerContextUsage = {
      usedTokens,
      windowTokens,
      compactAtTokens: defaultCompactAtTokens(windowTokens),
      segments:
        lastUsage.contextBreakdown !== undefined
          ? breakdownSegments(lastUsage.contextBreakdown)
          : legacyUsageSegments({
              turns,
              model,
              estSystem,
              usedTokens,
              scanCount: hasRunningTail && completedCount > 0 ? completedCount : turns.length,
              sessionEpoch,
              activeSummary,
            }),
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

  const windowTokens = sessionWindowTokens(model, undefined, turns);
  const systemTokens = systemOverheadTokens(turns, model, estSystem);
  const totals = sumTurns(turns, turns.length, sessionEpoch);
  const summaryChars = activeSummary?.trim().length ?? 0;

  const estTools = charsToTokens(totals.tools);
  const estConversation = charsToTokens(summaryChars + totals.convo);

  const segments: ReadonlyArray<ContextSegment> = [
    { key: "system", label: SEGMENT_LABEL.system, tokens: systemTokens },
    { key: "tools", label: SEGMENT_LABEL.tools, tokens: estTools },
    { key: "conversation", label: SEGMENT_LABEL.conversation, tokens: estConversation },
  ];
  return {
    usedTokens: segments.reduce((sum, segment) => sum + segment.tokens, 0),
    windowTokens,
    compactAtTokens: defaultCompactAtTokens(windowTokens),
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
  const tenth = Math.max(step, Math.round((windowTokens * 0.1) / step) * step);
  const max = maxCompactAtTokens(windowTokens);
  const min = Math.min(max, defaultCompactAtTokens(windowTokens), tenth);
  return { min, max, step };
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
