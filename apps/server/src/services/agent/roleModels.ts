import type { Agent, AgentModelRole, ModelSelection, ModelTierSource } from "@scuttle/contracts";
import { type ResolvedModelTiers, resolveSlotForRole } from "@scuttle/contracts";

export type RoleModelSource = Exclude<ModelTierSource, "inherit"> | "agent-profile";

export interface RoleModel {
  readonly model: ModelSelection;
  readonly source: RoleModelSource;
}

export const resolveRoleModel = (
  tiers: ResolvedModelTiers,
  agent: Pick<Agent, "modelStack"> | null,
  role: AgentModelRole,
): RoleModel | undefined => {
  const slot = resolveSlotForRole(tiers, role);
  if (slot?.value && slot.source !== "inherit") return { model: slot.value, source: slot.source };
  const profile = agent?.modelStack[role];
  return profile ? { model: profile, source: "agent-profile" } : undefined;
};
