import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentModelRole,
  BuiltInAgentModelRole,
  isBuiltInAgentModelRole,
  isMultiSeatRole,
  type ModelSelection,
  type ModelTierSource,
  resolveEffectiveModelTiers,
  type ResolvedModelTiers,
  resolveSlotForRole,
  isTaskRole,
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
  const key = isTaskRole(role) ? TASK_ROLE_KEYS[role] : role;
  const profile = agent?.modelStack[key];
  return profile ? { model: profile, source: "agent-profile" } : undefined;
};

const ROLE_ALIASES: ReadonlySet<AgentModelRole> = new Set(["agent", "workhorse", "review", "fast"]);

/** What each role runs in a project, as the one-line-per-role list a worker reads. */
export const listRoleModels = (
  db: Database,
  projectId: string,
  agent: Agent | null,
): ReadonlyArray<RoleModelLine> => {
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId,
    ...(agent ? { agentId: agent.id } : {}),
  });
  return [...BuiltInAgentModelRole.literals, ...tiers.customRoles.map((item) => item.key)].flatMap(
    (role): ReadonlyArray<RoleModelLine> => {
      const custom = tiers.customRoles.find((item) => item.key === role);
      if (custom)
        return [{ role, model: custom.selection.model + " (" + custom.description + ")" }];
      if (ROLE_ALIASES.has(role)) return [];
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
    },
  );
};
