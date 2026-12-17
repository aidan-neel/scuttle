const COPILOT_META_KEY = "github.com/copilot";

const COPILOT_CLIENT_EVENTS = [
  "subagent.started",
  "subagent.completed",
  "subagent.failed",
  "assistant.message_delta",
  "assistant.reasoning_delta",
  "session.compaction_complete",
  "assistant.turn_start",
  "assistant.idle",
  "tool.execution_start",
] as const;

export const buildClientCapabilitiesMeta = (agentId: string): Record<string, unknown> => {
  if (agentId === "copilot") {
    return {
      [COPILOT_META_KEY]: {
        events: [...COPILOT_CLIENT_EVENTS],
      },
    };
  }
  return {};
};

// Copilot's session/new reports a built-in default rather than the configured model.
export const shouldAlwaysSetModel = (agentId: string): boolean => agentId === "copilot";

// OpenCode's effort option lists the selected model's variants, which differ per model.
export const discoversEffortsPerModel = (agentId: string): boolean => agentId === "opencode";
