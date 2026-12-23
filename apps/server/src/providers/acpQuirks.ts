export const buildClientCapabilitiesMeta = (_agentId: string): Record<string, unknown> => ({});

export const shouldAlwaysSetModel = (_agentId: string): boolean => false;

// OpenCode's effort option lists the selected model's variants, which differ per model.
export const discoversEffortsPerModel = (agentId: string): boolean => agentId === "opencode";
