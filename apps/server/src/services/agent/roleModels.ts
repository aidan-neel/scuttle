import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentModelRole,
  isBuiltInAgentModelRole,
  isMultiSeatRole,
  isTaskRole,
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierSize,
  type ModelTierSource,
  MultiSeatRole,
  resolveEffectiveModelTiers,
  type ResolvedModelTiers,
  resolveSlotForRole,
  slotValue,
  TASK_ROLE_KEYS,
} from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import type { RoleModelLine } from "./workerBrief.ts";

type RoleModelSource = ModelTierSource | "agent-profile";

interface RoleModel {
  readonly model: ModelSelection;
  readonly source: RoleModelSource;
}

export const resolveRoleModel = (
  tiers: ResolvedModelTiers,
  agent: Pick<Agent, "modelStack"> | null,
  role: AgentModelRole,
): RoleModel | undefined => {
  if (!tiers.enabled) return undefined;
  const slot = resolveSlotForRole(tiers, role);
  if (slot.kind === "set") return { model: slot.value, source: slot.source };
  if (!isBuiltInAgentModelRole(role) || isMultiSeatRole(role)) return undefined;
  const canonical = isTaskRole(role) ? TASK_ROLE_KEYS[role] : role;
  const profile =
    agent?.modelStack[canonical] ??
    (role in (agent?.modelStack ?? {})
      ? agent?.modelStack[role as keyof Agent["modelStack"]]
      : undefined);
  return profile ? { model: profile, source: "agent-profile" } : undefined;
};

/** The size whose seat a role resolved to, or nothing for a profile, custom, or review model. */
export const tierSizeOf = (
  tiers: ResolvedModelTiers,
  selection: ModelSelection | undefined,
): ModelTierSize | undefined =>
  selection && MODEL_TIER_SIZES.find((size) => slotValue(tiers.sizes[size]) === selection);

export const readRoleTierSize = (
  db: Database,
  projectId: string,
  agent: Agent | null,
  role: AgentModelRole,
): ModelTierSize | undefined => {
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId,
    ...(agent ? { agentId: agent.id } : {}),
  });
  return tierSizeOf(tiers, resolveRoleModel(tiers, agent, role)?.model);
};

/** What each tier runs in a project, as the one-line-per-tier list a worker reads. */
export const listRoleModels = (
  db: Database,
  projectId: string,
  agent: Agent | null,
): ReadonlyArray<RoleModelLine> => {
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId,
    ...(agent ? { agentId: agent.id } : {}),
  });
  return [
    ...MODEL_TIER_SIZES,
    ...MultiSeatRole.literals,
    ...tiers.customRoles.map((item) => item.key),
  ].flatMap((role): ReadonlyArray<RoleModelLine> => {
    const custom = tiers.customRoles.find((item) => item.key === role);
    if (custom) return [{ role, model: custom.selection.model + " (" + custom.description + ")" }];
    if (isMultiSeatRole(role)) {
      const slot = tiers[role];
      return slot.kind === "set" && slot.value.length > 0
        ? [{ role, model: slot.value.map((s) => s.model).join(" + ") }]
        : [];
    }
    const found = resolveRoleModel(tiers, agent, role);
    if (!found) return [];
    const { model, effort } = found.model;
    return [{ role, model: effort ? `${model} (${effort})` : model }];
  });
};
