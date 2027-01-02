import type { ModelSelection } from "@scuttle/contracts";

export const helperModelEnv = (selection: ModelSelection | undefined): Record<string, string> =>
  selection?.helperModels === "off" && selection.providerKind === "claude"
    ? {
        CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
        // Despite the name, this also stops the small-model call that titles each session.
        CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
      }
    : {};

// Shell overrides would make every Scuttle session compact at an unexpected threshold.
const AUTOCOMPACT_ENV_OVERRIDES = new Set([
  "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
]);

const EXPLICIT_AUTOCOMPACT_KEYS = new Set([
  "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
  "DISABLE_AUTO_COMPACT",
]);

// Claude Code subtracts its output + buffer reserve (~33K tokens) from CLAUDE_CODE_AUTO_COMPACT_WINDOW.
export const CLAUDE_AUTOCOMPACT_RESERVE_TOKENS = 33_000;
export const CLAUDE_AUTOCOMPACT_MIN_WINDOW_TOKENS = 100_000;

export const claudeAutoCompactWindow = (
  compactAtTokens: number,
  contextWindowTokens?: number,
): number => {
  const target = Math.max(
    CLAUDE_AUTOCOMPACT_MIN_WINDOW_TOKENS,
    Math.round(compactAtTokens + CLAUDE_AUTOCOMPACT_RESERVE_TOKENS),
  );
  return contextWindowTokens !== undefined && contextWindowTokens > 0
    ? Math.min(contextWindowTokens, target)
    : target;
};

const isAutocompactOverride = (key: string): boolean =>
  AUTOCOMPACT_ENV_OVERRIDES.has(key.toUpperCase());

const hasExplicitAutocompactSetting = (
  ...sources: ReadonlyArray<Readonly<Record<string, string>> | undefined>
): boolean =>
  sources.some((source) =>
    Object.keys(source ?? {}).some((key) => EXPLICIT_AUTOCOMPACT_KEYS.has(key.toUpperCase())),
  );

export const buildClaudeTurnEnv = (
  runtimeEnv: Readonly<Record<string, string>>,
  extraEnv: Readonly<Record<string, string>> | undefined,
  configEnv?: Readonly<Record<string, string>>,
  budget?: {
    readonly captain?: boolean | undefined;
    readonly compactAtTokens?: number | undefined;
    readonly contextWindowTokens?: number | undefined;
  },
): Record<string, string> => {
  const explicitKeys = new Set(Object.keys(configEnv ?? {}).map((key) => key.toUpperCase()));
  const inherited = Object.entries(runtimeEnv).filter(
    ([key]) => explicitKeys.has(key.toUpperCase()) || !isAutocompactOverride(key),
  );
  const env: Record<string, string> = { ...Object.fromEntries(inherited), ...extraEnv };
  if (
    budget?.compactAtTokens !== undefined &&
    budget.compactAtTokens > 0 &&
    !hasExplicitAutocompactSetting(configEnv, extraEnv)
  ) {
    env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(
      claudeAutoCompactWindow(budget.compactAtTokens, budget.contextWindowTokens),
    );
  }
  if (extraEnv?.SCUTTLE_AGENT_ID && env.CLAUDE_CODE_DISABLE_AUTO_MEMORY === undefined) {
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  }
  if (
    budget?.captain &&
    !Object.keys(env).some((key) =>
      ["ENABLE_PROMPT_CACHING_1H", "CLAUDE_CODE_PROMPT_CACHE_TTL"].includes(key.toUpperCase()),
    )
  )
    env.ENABLE_PROMPT_CACHING_1H = "1";
  return env;
};
