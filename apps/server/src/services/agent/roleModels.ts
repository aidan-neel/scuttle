import type { Agent, AgentModelRole, ModelSelection, ModelTierSource } from "@scuttle/contracts";
import { isMultiSeatRole, type ResolvedModelTiers, resolveSlotForRole } from "@scuttle/contracts";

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
  const profile = isMultiSeatRole(role) ? undefined : agent?.modelStack[role];
  if (profile && (!slot?.value || slot.source === "astack"))
    return { model: profile, source: "agent-profile" };
  return slot?.value && slot.source !== "inherit"
    ? { model: slot.value, source: slot.source }
    : undefined;
};
