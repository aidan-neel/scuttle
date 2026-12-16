import {
  type Agent,
  type AgentModelStack,
  formatResolvedModelTiers,
  MODEL_TIER_SIZES,
  type ResolvedModelTiers,
} from "@scuttle/contracts";

const ROLES: ReadonlyArray<keyof AgentModelStack> = [
  ...MODEL_TIER_SIZES,
  "agent",
  "workhorse",
  "review",
  "fast",
];

export const formatModelStack = (agent: Agent, resolvedTiers: ResolvedModelTiers): string => {
  const tierBlock = formatResolvedModelTiers(resolvedTiers);
  if (!resolvedTiers.enabled) return tierBlock;
  const legacyLines = ROLES.map((role) => {
    const sel = agent.modelStack[role];
    return sel
      ? `- ${role}: ${sel.providerKind}/${sel.model}${sel.effort ? ` (${sel.effort})` : ""}`
      : null;
  }).filter((line): line is string => line !== null);
  return legacyLines.length === 0
    ? tierBlock
    : `${tierBlock}\nHead role overrides:\n${legacyLines.join("\n")}`;
};
