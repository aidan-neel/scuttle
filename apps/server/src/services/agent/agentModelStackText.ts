import { type Agent, type AgentModelStack, MODEL_TIER_SIZES } from "@scuttle/contracts";

const ROLES: ReadonlyArray<keyof AgentModelStack> = [
  ...MODEL_TIER_SIZES,
  "agent",
  "workhorse",
  "review",
  "fast",
];

export const formatRoleOverrides = (agent: Agent): string => {
  const legacyLines = ROLES.map((role) => {
    const sel = agent.modelStack[role];
    return sel
      ? `- ${role}: ${sel.providerKind}/${sel.model}${sel.effort ? ` (${sel.effort})` : ""}`
      : null;
  }).filter((line): line is string => line !== null);
  return legacyLines.length === 0 ? "" : `Head role overrides:\n${legacyLines.join("\n")}`;
};
