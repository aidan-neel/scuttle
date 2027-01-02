import { omitUndefined } from "@scuttle/shared/object";
import {
  type AntigravityAuthMethod,
  type ContextBreakdown,
  type EffortLevel,
  type InteractionMode,
  type ModelSelection,
  type ProviderKind,
  PromptChips,
  type RuntimeMode,
  ThreadAttachment,
  type ThreadRuntime,
  type ThreadStatus,
  type TurnOrigin,
  type TurnUsage,
} from "@scuttle/contracts";
import { ApprovalId, ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const lookupEnum = <T>(
  table: Readonly<Record<string, T>>,
  value: string | null | undefined,
): T | undefined =>
  value !== null && value !== undefined && Object.hasOwn(table, value) ? table[value] : undefined;

export const safeJsonParse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const THREAD_RUNTIMES = {
  local: "local",
  worktree: "worktree",
} as const satisfies Record<ThreadRuntime, ThreadRuntime>;

export const PROVIDER_KINDS = {
  claude: "claude",
  codex: "codex",
  antigravity: "antigravity",
  opencode: "opencode",
  muse: "muse",
  devin: "devin",
  "mistral-vibe": "mistral-vibe",
  cursor: "cursor",
} as const satisfies Record<ProviderKind, ProviderKind>;

export const EFFORT_LEVELS = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
} as const satisfies Record<EffortLevel, EffortLevel>;

export const ANTIGRAVITY_AUTH_METHODS = {
  "oauth-personal": "oauth-personal",
  "gemini-api-key": "gemini-api-key",
  "agent-platform": "agent-platform",
  "oauth-business": "oauth-business",
} as const satisfies Record<AntigravityAuthMethod, AntigravityAuthMethod>;

export const RUNTIME_MODES = {
  "approval-required": "approval-required",
  "auto-accept-edits": "auto-accept-edits",
  auto: "auto",
  "full-access": "full-access",
} as const satisfies Record<RuntimeMode, RuntimeMode>;

export const INTERACTION_MODES = {
  default: "default",
  plan: "plan",
} as const satisfies Record<InteractionMode, InteractionMode>;

export const TURN_ORIGINS = {
  user: "user",
  system: "system",
  agent: "agent",
  bounce: "bounce",
  checkin: "checkin",
} as const satisfies Record<TurnOrigin, TurnOrigin>;

const decodeThreadAttachments = Schema.decodeUnknownOption(Schema.Array(ThreadAttachment));

export const parseThreadAttachments = (
  raw: string | null | undefined,
): ReadonlyArray<ThreadAttachment> => {
  if (!raw || raw === "[]") return [];
  const decoded = decodeThreadAttachments(safeJsonParse(raw));
  return decoded._tag === "Some" ? decoded.value : [];
};

const decodePromptChips = Schema.decodeUnknownOption(PromptChips);

export const parsePromptChips = (raw: string | null | undefined): PromptChips => {
  if (!raw || raw === "[]") return [];
  const decoded = decodePromptChips(safeJsonParse(raw));
  return decoded._tag === "Some" ? decoded.value : [];
};

export const promptChipsJson = (chips: PromptChips | undefined): string | null =>
  chips && chips.length > 0 ? JSON.stringify(chips) : null;

export const FALLBACK_MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

const IDLE_STATUS: ThreadStatus = { kind: "idle" };

export const parseThreadStatus = (raw: string): ThreadStatus => {
  if (raw === '{"kind":"idle"}') return IDLE_STATUS;
  const parsed = safeJsonParse(raw);
  if (!isRecord(parsed) || typeof parsed.kind !== "string") return IDLE_STATUS;
  switch (parsed.kind) {
    case "idle":
      return IDLE_STATUS;
    case "running":
      if (
        typeof parsed.startedAt === "string" &&
        (parsed.phase === "thinking" || parsed.phase === "working")
      ) {
        return { kind: "running", startedAt: parsed.startedAt, phase: parsed.phase };
      }
      return IDLE_STATUS;
    case "needs-input":
      if (typeof parsed.approvalId === "string" && parsed.approvalId.length > 0) {
        return {
          kind: "needs-input",
          approvalId: ApprovalId.make(parsed.approvalId),
          ...(parsed.turnEnded === true ? { turnEnded: true } : {}),
        };
      }
      return IDLE_STATUS;
    case "error":
      if (typeof parsed.message === "string") {
        return { kind: "error", message: parsed.message };
      }
      return IDLE_STATUS;
    default:
      return IDLE_STATUS;
  }
};

const isOptionalNumber = (value: unknown): value is number | undefined =>
  value === undefined || (typeof value === "number" && Number.isFinite(value));

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const parseContextBreakdown = (raw: unknown): ContextBreakdown | undefined => {
  if (!isRecord(raw)) return undefined;
  const { system, tools, rules, skills, mcp, environment, conversation, unattributed } = raw;
  if (
    !isNonNegativeNumber(system) ||
    !isNonNegativeNumber(tools) ||
    !isNonNegativeNumber(rules) ||
    !isNonNegativeNumber(skills) ||
    !isNonNegativeNumber(mcp) ||
    !isNonNegativeNumber(environment) ||
    !isNonNegativeNumber(conversation) ||
    (unattributed !== undefined && !isNonNegativeNumber(unattributed))
  ) {
    return undefined;
  }

  // Legacy rows folded unknown context into system and cannot separate the two.
  return {
    system: unattributed === undefined ? 0 : system,
    tools,
    rules,
    skills,
    mcp,
    environment,
    conversation,
    unattributed: unattributed ?? system,
  };
};

export const parseTurnUsage = (raw: string | null | undefined): TurnUsage | undefined => {
  if (!raw) return undefined;
  const parsed = safeJsonParse(raw);
  if (!isRecord(parsed)) return undefined;
  const {
    contextTokens,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheMeasuredTokens,
    cacheCreation1hTokens,
    cacheCreationTokens,
    contextWindowTokens,
    startContextTokens,
    contextBreakdown,
  } = parsed;
  if (
    typeof inputTokens !== "number" ||
    !Number.isFinite(inputTokens) ||
    typeof outputTokens !== "number" ||
    !Number.isFinite(outputTokens) ||
    !isOptionalNumber(contextTokens) ||
    !isOptionalNumber(cacheReadTokens) ||
    !isOptionalNumber(cacheMeasuredTokens) ||
    !isOptionalNumber(cacheCreation1hTokens) ||
    !isOptionalNumber(cacheCreationTokens) ||
    !isOptionalNumber(contextWindowTokens) ||
    !isOptionalNumber(startContextTokens)
  ) {
    return undefined;
  }
  return {
    inputTokens,
    outputTokens,
    ...omitUndefined({
      contextTokens,
      cacheReadTokens,
      cacheMeasuredTokens,
      cacheCreation1hTokens,
      cacheCreationTokens,
      contextWindowTokens,
      startContextTokens,
      contextBreakdown: parseContextBreakdown(contextBreakdown),
    }),
  };
};

const MAX_MODEL_SELECTION_CACHE = 64;
const modelSelectionCache = new Map<string, ModelSelection>();

export const parseModelSelection = (raw: string, fallback: ModelSelection): ModelSelection => {
  const cached = modelSelectionCache.get(raw);
  if (cached !== undefined) return cached;
  const parsed = safeJsonParse(raw);
  if (!isRecord(parsed)) return fallback;
  const { providerId, providerKind, model, effort, helperModels } = parsed;
  if (typeof providerId !== "string" || providerId.length === 0 || typeof model !== "string") {
    return fallback;
  }
  const kind =
    typeof providerKind === "string" ? lookupEnum(PROVIDER_KINDS, providerKind) : undefined;
  if (kind === undefined) return fallback;
  const base: ModelSelection = {
    providerId: ProviderId.make(providerId),
    providerKind: kind,
    model,
    ...(helperModels === "off" ? ({ helperModels: "off" } as const) : {}),
  };
  let result: ModelSelection;
  if (effort === undefined) {
    result = base;
  } else {
    const parsedEffort = typeof effort === "string" ? lookupEnum(EFFORT_LEVELS, effort) : undefined;
    if (parsedEffort === undefined) return fallback;
    result = { ...base, effort: parsedEffort };
  }
  if (modelSelectionCache.size >= MAX_MODEL_SELECTION_CACHE) {
    const oldest = modelSelectionCache.keys().next().value;
    if (oldest !== undefined) modelSelectionCache.delete(oldest);
  }
  modelSelectionCache.set(raw, result);
  return result;
};

export const parseStringArray = (raw: string): string[] => {
  if (raw === "[]") return [];
  const parsed = safeJsonParse(raw);
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") return [];
    out.push(item);
  }
  return out;
};
