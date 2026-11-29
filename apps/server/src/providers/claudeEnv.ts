import type { ModelSelection } from "@scuttle/contracts";

export const helperModelEnv = (selection: ModelSelection | undefined): Record<string, string> =>
  selection?.helperModels === "off" && selection.providerKind === "claude"
    ? {
        CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
        // Despite the name, this also stops the small-model call that titles each session.
        CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
      }
    : {};

export const buildClaudeTurnEnv = (
  runtimeEnv: Readonly<Record<string, string>>,
  extraEnv: Readonly<Record<string, string>> | undefined,
): Record<string, string> => {
  const env: Record<string, string> = { ...runtimeEnv, ...extraEnv };
  if (extraEnv?.SCUTTLE_AGENT_ID && env.CLAUDE_CODE_DISABLE_AUTO_MEMORY === undefined) {
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  }
  return env;
};
