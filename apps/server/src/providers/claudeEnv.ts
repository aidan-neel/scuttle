import type { ModelSelection } from "@scuttle/contracts";

export const helperModelEnv = (selection: ModelSelection | undefined): Record<string, string> =>
  selection?.helperModels === "off" && selection.providerKind === "claude"
    ? {
        CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
        // Despite the name, this also stops the small-model call that titles each session.
        CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
      }
    : {};

// A shell profile that sets this would make every Scuttle worker compact early.
const AUTOCOMPACT_OVERRIDE = "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE";

const isAutocompactOverride = (key: string): boolean => key.toUpperCase() === AUTOCOMPACT_OVERRIDE;

export const buildClaudeTurnEnv = (
  runtimeEnv: Readonly<Record<string, string>>,
  extraEnv: Readonly<Record<string, string>> | undefined,
  configEnv?: Readonly<Record<string, string>>,
): Record<string, string> => {
  const keepOverride = Object.keys(configEnv ?? {}).some(isAutocompactOverride);
  const inherited = Object.entries(runtimeEnv).filter(
    ([key]) => keepOverride || !isAutocompactOverride(key),
  );
  const env: Record<string, string> = { ...Object.fromEntries(inherited), ...extraEnv };
  if (extraEnv?.SCUTTLE_AGENT_ID && env.CLAUDE_CODE_DISABLE_AUTO_MEMORY === undefined) {
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  }
  return env;
};
