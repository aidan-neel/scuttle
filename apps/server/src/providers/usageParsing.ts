import { omitUndefined } from "@scuttle/shared/object";
import type { TurnUsage } from "@scuttle/contracts";
import { isObject } from "./guards.ts";
import type { ModelCost } from "./types.ts";

const asNonNegNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const asPositiveNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

const toTurnUsage = (counts: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number | undefined;
  readonly cacheCreationTokens: number | undefined;
  readonly contextWindowTokens: number | undefined;
}): TurnUsage => ({
  inputTokens: counts.inputTokens,
  outputTokens: counts.outputTokens,
  ...(counts.cacheReadTokens !== undefined ? { cacheReadTokens: counts.cacheReadTokens } : {}),
  ...(counts.cacheCreationTokens !== undefined && counts.cacheCreationTokens > 0
    ? { cacheCreationTokens: counts.cacheCreationTokens }
    : {}),
  ...(counts.contextWindowTokens !== undefined
    ? { contextWindowTokens: counts.contextWindowTokens }
    : {}),
});

const contextWindowOf = (record: Record<string, unknown>) =>
  asPositiveNumber(record.contextWindow) ?? asPositiveNumber(record.context_window);

const normalizeClaudeModelKey = (model: string): string =>
  model
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, "")
    .replace(/-\d{8}$/, "");

const claudeModelFamily = (model: string): string | undefined => {
  const normalized = normalizeClaudeModelKey(model);
  for (const family of ["opus", "sonnet", "haiku", "fable", "mythos"]) {
    if (normalized.includes(family)) return family;
  }
  return undefined;
};

const modelUsagePromptTokens = (record: Record<string, unknown>): number =>
  (asNonNegNumber(record.inputTokens) ?? asNonNegNumber(record.input_tokens) ?? 0) +
  (asNonNegNumber(record.cacheReadInputTokens) ??
    asNonNegNumber(record.cache_read_input_tokens) ??
    0) +
  (asNonNegNumber(record.cacheCreationInputTokens) ??
    asNonNegNumber(record.cache_creation_input_tokens) ??
    0);

const extractClaudeModelContextWindow = (
  modelUsage: unknown,
  preferredModel?: string,
): number | undefined => {
  if (!isObject(modelUsage)) return undefined;
  const entries = Object.entries(modelUsage).flatMap(([key, value]) => {
    if (!isObject(value)) return [];
    const contextWindow = contextWindowOf(value);
    if (contextWindow === undefined) return [];
    return [{ key, normalized: normalizeClaudeModelKey(key), value, contextWindow }];
  });
  if (entries.length === 0) return undefined;

  if (preferredModel) {
    const exact = entries.find((entry) => entry.key === preferredModel);
    if (exact) return exact.contextWindow;

    const normalizedPreferred = normalizeClaudeModelKey(preferredModel);
    if (normalizedPreferred.length > 0 && normalizedPreferred !== "default") {
      const normalizedExact = entries.find((entry) => entry.normalized === normalizedPreferred);
      if (normalizedExact) return normalizedExact.contextWindow;

      const fuzzy = entries.find(
        (entry) =>
          entry.normalized.includes(normalizedPreferred) ||
          normalizedPreferred.includes(entry.normalized),
      );
      if (fuzzy) return fuzzy.contextWindow;

      const preferredFamily = claudeModelFamily(normalizedPreferred);
      if (preferredFamily) {
        const familyMatch = entries.find(
          (entry) => claudeModelFamily(entry.normalized) === preferredFamily,
        );
        if (familyMatch) return familyMatch.contextWindow;
      }
    }
  }

  // When the preferred model is an alias like "default", prefer the main model by prompt tokens
  // rather than the first object key (which can be a 200K helper model such as Haiku).
  let best = entries[0]!;
  let bestTokens = modelUsagePromptTokens(best.value);
  for (let index = 1; index < entries.length; index += 1) {
    const candidate = entries[index]!;
    const candidateTokens = modelUsagePromptTokens(candidate.value);
    if (
      candidateTokens > bestTokens ||
      (candidateTokens === bestTokens && candidate.contextWindow > best.contextWindow)
    ) {
      best = candidate;
      bestTokens = candidateTokens;
    }
  }
  return best.contextWindow;
};

const parseClaudeUsageRecord = (
  record: Record<string, unknown>,
  contextWindowTokens?: number,
  previous?: TurnUsage,
): TurnUsage | undefined => {
  const inputTokens = asNonNegNumber(record.input_tokens) ?? asNonNegNumber(record.inputTokens);
  const outputTokens = asNonNegNumber(record.output_tokens) ?? asNonNegNumber(record.outputTokens);
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  const cacheReadTokens =
    asNonNegNumber(record.cache_read_input_tokens) ?? asNonNegNumber(record.cacheReadTokens);
  const writes = isObject(record.cache_creation) ? record.cache_creation : undefined;
  const hour = asNonNegNumber(writes?.ephemeral_1h_input_tokens);
  const short = asNonNegNumber(writes?.ephemeral_5m_input_tokens);
  const cacheCreationTokens =
    asNonNegNumber(record.cache_creation_input_tokens) ??
    asNonNegNumber(record.cacheCreationTokens) ??
    (writes ? (hour ?? 0) + (short ?? 0) : undefined);
  const hourly =
    hour ??
    (short !== undefined
      ? Math.max(0, (cacheCreationTokens ?? 0) - short)
      : previous?.cacheCreation1hTokens);
  return {
    ...(hourly ? { cacheCreation1hTokens: hourly } : {}),
    ...toTurnUsage({
      inputTokens: inputTokens ?? previous?.inputTokens ?? 0,
      outputTokens: outputTokens ?? previous?.outputTokens ?? 0,
      cacheReadTokens: cacheReadTokens ?? previous?.cacheReadTokens,
      cacheCreationTokens: cacheCreationTokens ?? previous?.cacheCreationTokens,
      contextWindowTokens,
    }),
  };
};

export const parseClaudeUsage = (
  parsed: Record<string, unknown>,
  preferredModel?: string,
  lastStreamedCall?: TurnUsage,
): TurnUsage | undefined => {
  const contextWindowTokens = extractClaudeModelContextWindow(parsed.modelUsage, preferredModel);
  const iterations =
    isObject(parsed.usage) && Array.isArray(parsed.usage.iterations)
      ? parsed.usage.iterations
      : Array.isArray(parsed.iterations)
        ? parsed.iterations
        : undefined;
  if (iterations && iterations.length > 0) {
    for (let idx = iterations.length - 1; idx >= 0; idx -= 1) {
      const entry = iterations[idx];
      if (!isObject(entry)) continue;
      const candidate = isObject(entry.usage) ? entry.usage : entry;
      const usage = parseClaudeUsageRecord(candidate, contextWindowTokens);
      if (usage) return usage;
    }
  }
  // Without iterations the result only carries whole-turn totals, which overstate the context.
  if (lastStreamedCall) {
    return {
      ...lastStreamedCall,
      ...(contextWindowTokens !== undefined ? { contextWindowTokens } : {}),
    };
  }
  if (isObject(parsed.usage)) {
    return parseClaudeUsageRecord(parsed.usage, contextWindowTokens);
  }
  return undefined;
};

export const parseClaudeStreamedCall = (
  event: Record<string, unknown>,
  previous?: TurnUsage,
): TurnUsage | undefined =>
  isObject(event.usage) ? parseClaudeUsageRecord(event.usage, undefined, previous) : undefined;

const measuredPrompt = (usage: TurnUsage) =>
  usage.cacheMeasuredTokens ?? (usage.cacheReadTokens === undefined ? 0 : promptTokens(usage));
export const addTurnUsage = (total: TurnUsage | undefined, call: TurnUsage): TurnUsage => {
  if (!total) return call;
  const measured = measuredPrompt(total) + measuredPrompt(call);
  const hourly = (total.cacheCreation1hTokens ?? 0) + (call.cacheCreation1hTokens ?? 0);
  const cacheReadTokens =
    total.cacheReadTokens === undefined && call.cacheReadTokens === undefined
      ? undefined
      : (total.cacheReadTokens ?? 0) + (call.cacheReadTokens ?? 0);
  const usage = toTurnUsage({
    inputTokens: total.inputTokens + call.inputTokens,
    outputTokens: total.outputTokens + call.outputTokens,
    cacheReadTokens,
    cacheCreationTokens: (total.cacheCreationTokens ?? 0) + (call.cacheCreationTokens ?? 0),
    contextWindowTokens: undefined,
  });
  return {
    ...usage,
    ...(cacheReadTokens !== undefined && measured < promptTokens(usage)
      ? { cacheMeasuredTokens: measured }
      : {}),
    ...(hourly ? { cacheCreation1hTokens: hourly } : {}),
  };
};

export const toolResultChars = (content: unknown): number | undefined => {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return undefined;
  let chars = 0;
  for (const part of content) {
    if (isObject(part) && typeof part.text === "string") chars += part.text.length;
  }
  return chars;
};

export const promptTokens = (usage: TurnUsage): number =>
  usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheCreationTokens ?? 0);

export const parseClaudeTurnTotals = (
  parsed: Record<string, unknown>,
  streamed?: TurnUsage,
): TurnUsage | undefined => {
  if (!isObject(parsed.usage)) return undefined;
  const totals = parseClaudeUsageRecord(parsed.usage, undefined, streamed);
  if (!totals || !streamed || streamed.cacheReadTokens === undefined) return totals;
  const reads =
    asNonNegNumber(parsed.usage.cache_read_input_tokens) ??
    asNonNegNumber(parsed.usage.cacheReadTokens);
  const measured = measuredPrompt(streamed);
  return reads === undefined && measured < promptTokens(totals)
    ? { ...totals, cacheMeasuredTokens: measured }
    : totals;
};

export const parseClaudeModelCosts = (
  parsed: Record<string, unknown>,
): ReadonlyArray<ModelCost> | undefined => {
  if (!isObject(parsed.modelUsage)) return undefined;
  const costs = Object.entries(parsed.modelUsage).flatMap(([model, entry]) => {
    if (!isObject(entry)) return [];
    const costUsd = asNonNegNumber(entry.costUSD);
    if (costUsd === undefined) return [];
    return [
      {
        model,
        costUsd,
        inputTokens: asNonNegNumber(entry.inputTokens) ?? 0,
        outputTokens: asNonNegNumber(entry.outputTokens) ?? 0,
        ...omitUndefined({ cacheReadTokens: asNonNegNumber(entry.cacheReadInputTokens) }),
        cacheCreationTokens: asNonNegNumber(entry.cacheCreationInputTokens) ?? 0,
      },
    ];
  });
  return costs.length > 0 ? costs : undefined;
};

const parseCodexBreakdown = (
  breakdown: Record<string, unknown>,
  contextWindowTokens: number | undefined,
): TurnUsage | undefined => {
  const rawInput = asNonNegNumber(breakdown.inputTokens) ?? asNonNegNumber(breakdown.input_tokens);
  const outputTokens =
    asNonNegNumber(breakdown.outputTokens) ?? asNonNegNumber(breakdown.output_tokens);
  if (rawInput === undefined && outputTokens === undefined) return undefined;

  const cacheReadTokens =
    asNonNegNumber(breakdown.cachedInputTokens) ??
    asNonNegNumber(breakdown.cached_input_tokens) ??
    asNonNegNumber(breakdown.cacheReadTokens);
  const cacheCreationTokens =
    asNonNegNumber(breakdown.cacheWriteInputTokens) ??
    asNonNegNumber(breakdown.cache_write_input_tokens) ??
    asNonNegNumber(breakdown.cacheCreationTokens);
  const totalTokens =
    asNonNegNumber(breakdown.totalTokens) ?? asNonNegNumber(breakdown.total_tokens);

  const isDisjoint =
    totalTokens !== undefined &&
    rawInput !== undefined &&
    outputTokens !== undefined &&
    cacheReadTokens !== undefined &&
    rawInput + cacheReadTokens + (cacheCreationTokens ?? 0) + outputTokens === totalTokens;

  const inputTokens =
    rawInput === undefined
      ? 0
      : isDisjoint
        ? rawInput
        : Math.max(0, rawInput - (cacheReadTokens ?? 0));

  return toTurnUsage({
    inputTokens,
    outputTokens: outputTokens ?? 0,
    cacheReadTokens,
    cacheCreationTokens,
    contextWindowTokens,
  });
};

const codexTokenUsageOf = (params: Record<string, unknown>) =>
  isObject(params.tokenUsage) ? params.tokenUsage : params;

/** The latest model call, which is what the context window holds now. */
export const parseCodexTokenUsage = (params: Record<string, unknown>): TurnUsage | undefined => {
  const tokenUsage = codexTokenUsageOf(params);
  const last = isObject(tokenUsage.last)
    ? tokenUsage.last
    : isObject(params.last)
      ? params.last
      : undefined;
  if (!last) return undefined;

  const contextWindowTokens =
    asPositiveNumber(tokenUsage.modelContextWindow) ??
    asPositiveNumber(params.modelContextWindow) ??
    asPositiveNumber(tokenUsage.contextWindowTokens) ??
    asPositiveNumber(params.contextWindowTokens);
  return parseCodexBreakdown(last, contextWindowTokens);
};

/** Every call the Codex thread has billed so far. */
export const parseCodexTokenTotal = (params: Record<string, unknown>): TurnUsage | undefined => {
  const total = codexTokenUsageOf(params).total;
  return isObject(total) ? parseCodexBreakdown(total, undefined) : undefined;
};

export const subtractTurnUsage = (total: TurnUsage, earlier: TurnUsage): TurnUsage =>
  toTurnUsage({
    inputTokens: Math.max(0, total.inputTokens - earlier.inputTokens),
    outputTokens: Math.max(0, total.outputTokens - earlier.outputTokens),
    cacheReadTokens:
      total.cacheReadTokens === undefined || earlier.cacheReadTokens === undefined
        ? undefined
        : Math.max(0, total.cacheReadTokens - earlier.cacheReadTokens),
    cacheCreationTokens: Math.max(
      0,
      (total.cacheCreationTokens ?? 0) - (earlier.cacheCreationTokens ?? 0),
    ),
    contextWindowTokens: undefined,
  });

export const parseAcpUsage = (promptRes: Record<string, unknown>): TurnUsage | undefined => {
  const u = isObject(promptRes.usage) ? promptRes.usage : undefined;
  const size = asPositiveNumber(promptRes.size);
  if (u) {
    const rawInput = asNonNegNumber(u.inputTokens) ?? asNonNegNumber(u.input_tokens);
    const outputTokens = asNonNegNumber(u.outputTokens) ?? asNonNegNumber(u.output_tokens);
    if (rawInput !== undefined || outputTokens !== undefined) {
      const cacheReadTokens =
        asNonNegNumber(u.cachedReadTokens) ??
        asNonNegNumber(u.cacheReadTokens) ??
        asNonNegNumber(u.cache_read_input_tokens);
      const cacheCreationTokens =
        asNonNegNumber(u.cachedWriteTokens) ??
        asNonNegNumber(u.cacheCreationTokens) ??
        asNonNegNumber(u.cache_creation_input_tokens);
      const contextWindowTokens =
        asPositiveNumber(u.contextWindowTokens) ??
        asPositiveNumber(u.contextWindow) ??
        asPositiveNumber(promptRes.contextWindowTokens) ??
        size;
      const thoughtTokens = asNonNegNumber(u.thoughtTokens) ?? 0;
      const totalTokens = asNonNegNumber(u.totalTokens) ?? asNonNegNumber(u.total_tokens);
      const disjointSum =
        (rawInput ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0) + (cacheCreationTokens ?? 0);
      const reasoningSeparate = thoughtTokens > 0 && totalTokens === disjointSum + thoughtTokens;
      const isDisjoint = reasoningSeparate || totalTokens === disjointSum;
      const normalizedInput =
        rawInput === undefined
          ? 0
          : !isDisjoint && cacheReadTokens !== undefined && rawInput >= cacheReadTokens
            ? rawInput - cacheReadTokens
            : rawInput;
      return toTurnUsage({
        inputTokens: normalizedInput,
        outputTokens: (outputTokens ?? 0) + (reasoningSeparate ? thoughtTokens : 0),
        cacheReadTokens,
        cacheCreationTokens,
        contextWindowTokens,
      });
    }
  }

  const used = asNonNegNumber(promptRes.used);
  if (used !== undefined) {
    return {
      contextTokens: used,
      inputTokens: 0,
      outputTokens: 0,
      ...(size !== undefined ? { contextWindowTokens: size } : {}),
    };
  }
  return undefined;
};

export const parseAcpCostUsd = (promptRes: unknown): number | undefined => {
  if (!isObject(promptRes)) return undefined;
  const costObj = isObject(promptRes.cost) ? promptRes.cost : undefined;
  const usageObj = isObject(promptRes.usage) ? promptRes.usage : undefined;
  return (
    asPositiveNumber(costObj?.totalUsd) ??
    asPositiveNumber(usageObj?.costUsd) ??
    asPositiveNumber(promptRes.total_cost_usd)
  );
};
