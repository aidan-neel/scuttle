import {
  type ContextWindowEvidence,
  contextOccupancyTokens,
  defaultCompactAtTokens,
  sessionWindowTokens,
  type TurnUsage,
} from "@scuttle/contracts";

export type ContextSegmentKey = "system" | "tools" | "conversation";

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
    readonly kind: string;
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

const CHARS_PER_TOKEN = 4;
const DEFAULT_SYSTEM_CHARS = 48_000;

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

const turnCharCache = new WeakMap<ContextTurn, TurnCharCounts>();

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

// A turn's first request holds the system prompt, tool definitions, and the prompt. Tool output
// joins only later requests, and the char count never sees it, so a stored tool turn without the
// first-request figure cannot measure the overhead.
function fixedContextTokens(turn: ContextTurn, usage: TurnUsage): number | undefined {
  if (usage.startContextTokens !== undefined) {
    return usage.startContextTokens - toTokens(turn.userMessage.length);
  }
  if (ranTools(turn)) return undefined;
  const chars = getTurnChars(turn);

  return contextOccupancyTokens(usage) - toTokens(chars.tools + chars.convo);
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

    const windowTokens = sessionWindowTokens(model, lastUsage, turns);
    const baseSystem = systemOverheadTokens(turns, model, estSystem);
    const usedTokens = contextOccupancyTokens(lastUsage);
    const systemTokens = usedTokens === 0 ? 0 : Math.min(usedTokens, baseSystem);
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
      compactAtTokens: defaultCompactAtTokens(windowTokens),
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

  const windowTokens = sessionWindowTokens(model, undefined, turns);
  const systemTokens = systemOverheadTokens(turns, model, estSystem);
  const totals = sumTurns(turns, turns.length, sessionEpoch);
  const summaryChars = activeSummary?.trim().length ?? 0;

  const estTools = toTokens(totals.tools);
  const estConversation = toTokens(summaryChars + totals.convo);

  const segments: ReadonlyArray<ContextSegment> = [
    { key: "system", label: "System prompt", tokens: systemTokens },
    { key: "tools", label: "Tools & activities", tokens: estTools },
    { key: "conversation", label: "Conversation", tokens: estConversation },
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
