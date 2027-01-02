import { AgentId, ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelSelection } from "./provider.ts";

export const MODEL_TIER_SIZES = ["medium", "high", "ultra"] as const;

export const ModelTierSize = Schema.Literals([...MODEL_TIER_SIZES]);
export type ModelTierSize = typeof ModelTierSize.Type;

export const TASK_ROLE_KEYS = {
  medium: "medium",
  high: "high",
  ultra: "ultra",
  nano: "medium",
  small: "medium",
  worker: "medium",
  exploration: "medium",
  verification: "medium",
  fast: "medium",
  workhorse: "medium",
  coding: "high",
  debugging: "high",
  design: "high",
  kernel: "high",
  ml: "high",
  large: "high",
  xlarge: "high",
  hard: "high",
  max: "ultra",
  escalation: "ultra",
} as const satisfies Record<string, ModelTierSize>;
export type TaskRole = keyof typeof TASK_ROLE_KEYS;
export const isTaskRole = (role: string): role is TaskRole => Object.hasOwn(TASK_ROLE_KEYS, role);
export const TASK_ROLES = Object.keys(TASK_ROLE_KEYS).filter(isTaskRole);

const REASONING_BUDGETS = ["small", "medium", "large", "unlimited"] as const;

export const ReasoningBudget = Schema.Literals([...REASONING_BUDGETS]);
export type ReasoningBudget = typeof ReasoningBudget.Type;

export const ModelTierScope = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["global"]) }),
  Schema.Struct({ kind: Schema.Literals(["project"]), projectId: ProjectId }),
  Schema.Struct({ kind: Schema.Literals(["agent"]), agentId: AgentId }),
]);
export type ModelTierScope = typeof ModelTierScope.Type;

export const CUSTOM_ROLE_PATTERN = "^custom:[a-z][a-z0-9-]{0,39}$";
export const CustomRoleKey = Schema.String.check(Schema.isPattern(new RegExp(CUSTOM_ROLE_PATTERN)));
export const CustomModelRole = Schema.Struct({
  key: CustomRoleKey,
  name: Schema.String.check(Schema.isMaxLength(40), Schema.isPattern(/^[^\r\n]*\S[^\r\n]*$/)),
  description: Schema.String.check(
    Schema.isMaxLength(160),
    Schema.isPattern(/^[^\r\n]*\S[^\r\n]*$/),
  ),
  selection: ModelSelection,
});
export type CustomModelRole = typeof CustomModelRole.Type;

const CustomRoles = Schema.Array(CustomModelRole).check(
  Schema.makeFilter(
    (roles) => roles.length <= 32 && new Set(roles.map((role) => role.key)).size === roles.length,
  ),
);

export const ModelTierConfig = Schema.Struct({
  customRoles: Schema.optionalKey(CustomRoles),
  budget: Schema.optionalKey(ReasoningBudget),
  medium: Schema.optionalKey(ModelSelection),
  high: Schema.optionalKey(ModelSelection),
  ultra: Schema.optionalKey(ModelSelection),
  coding: Schema.optionalKey(ModelSelection),
  debugging: Schema.optionalKey(ModelSelection),
  kernel: Schema.optionalKey(ModelSelection),
  ml: Schema.optionalKey(ModelSelection),
  nano: Schema.optionalKey(ModelSelection),
  small: Schema.optionalKey(ModelSelection),
  large: Schema.optionalKey(ModelSelection),
  xlarge: Schema.optionalKey(ModelSelection),
  max: Schema.optionalKey(ModelSelection),
  design: Schema.optionalKey(ModelSelection),
  panel: Schema.optionalKey(Schema.Array(ModelSelection)),
  council: Schema.optionalKey(Schema.Array(ModelSelection)),
});
export type ModelTierConfig = typeof ModelTierConfig.Type;

export const normalizeModelTierConfig = (config: ModelTierConfig): ModelTierConfig => {
  const medium = config.medium ?? config.small ?? config.nano;
  const high =
    config.high ??
    config.large ??
    config.coding ??
    config.debugging ??
    config.design ??
    config.kernel ??
    config.ml ??
    config.xlarge;
  const ultra = config.ultra ?? config.max;

  return {
    ...(config.budget !== undefined ? { budget: config.budget } : {}),
    ...(medium !== undefined ? { medium } : {}),
    ...(high !== undefined ? { high } : {}),
    ...(ultra !== undefined ? { ultra } : {}),
    ...(config.customRoles?.length ? { customRoles: config.customRoles } : {}),
    ...(config.panel !== undefined && config.panel.length > 0 ? { panel: [...config.panel] } : {}),
    ...(config.council !== undefined && config.council.length > 0
      ? { council: [...config.council] }
      : {}),
  };
};

export const ScopedModelTierConfigs = Schema.Struct({
  global: ModelTierConfig,
  projects: Schema.Record(Schema.String, ModelTierConfig),
  agents: Schema.Record(Schema.String, ModelTierConfig),
  enabled: Schema.Boolean,
});
export type ScopedModelTierConfigs = typeof ScopedModelTierConfigs.Type;

export const GlobalModelStackSyncSnapshot = Schema.Struct({
  enabled: Schema.Boolean,
  global: ModelTierConfig,
  updatedAt: Schema.NullOr(Schema.String),
});
export type GlobalModelStackSyncSnapshot = typeof GlobalModelStackSyncSnapshot.Type;

export const ApplyModelStackSyncResult = Schema.Struct({
  applied: Schema.Boolean,
  snapshot: GlobalModelStackSyncSnapshot,
  modelTiers: ScopedModelTierConfigs,
});
export type ApplyModelStackSyncResult = typeof ApplyModelStackSyncResult.Type;

export const EMPTY_SCOPED_MODEL_TIERS: ScopedModelTierConfigs = {
  enabled: false,
  global: {},
  projects: {},
  agents: {},
};

export const UpdateModelTierConfigInput = Schema.Struct({
  scope: ModelTierScope,
  config: ModelTierConfig,
});
export type UpdateModelTierConfigInput = typeof UpdateModelTierConfigInput.Type;

export const UpdateModelStackEnabledInput = Schema.Struct({ enabled: Schema.Boolean });
export type UpdateModelStackEnabledInput = typeof UpdateModelStackEnabledInput.Type;

export const ScuttleSkill = Schema.Struct({
  id: Schema.String,
  command: Schema.String,
  name: Schema.String,
  description: Schema.String,
  path: Schema.String,
  source: Schema.Literals(["vendored", "repo", "personal", "external"]),
  hidden: Schema.Boolean,
  overridesBuiltIn: Schema.optionalKey(Schema.Literals([true])),
  importedFromAgent: Schema.optionalKey(Schema.Literals([true])),
});
export type ScuttleSkill = typeof ScuttleSkill.Type;

export const ScuttleSkillDetail = Schema.Struct({
  skill: ScuttleSkill,
  activeFile: Schema.String,
  content: Schema.String,
  files: Schema.Array(Schema.String),
});
export type ScuttleSkillDetail = typeof ScuttleSkillDetail.Type;

export const SkillSettings = Schema.Struct({
  enabled: Schema.Boolean,
  optInPromptResolved: Schema.Boolean,
});
export type SkillSettings = typeof SkillSettings.Type;

export const UpdateSkillSettingsInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  optInPromptResolved: Schema.optionalKey(Schema.Literals([true])),
});
export type UpdateSkillSettingsInput = typeof UpdateSkillSettingsInput.Type;

export type ModelTierSource = "agent" | "project" | "global";

export type ResolvedSlot<T> =
  | { readonly kind: "unset" }
  | { readonly kind: "set"; readonly value: T; readonly source: ModelTierSource };

export interface ResolvedModelTiers {
  readonly enabled: boolean;
  readonly customRoles: ReadonlyArray<CustomModelRole & { readonly source: ModelTierSource }>;
  readonly budget: ResolvedSlot<ReasoningBudget>;
  readonly sizes: Readonly<Record<ModelTierSize, ResolvedSlot<ModelSelection>>>;
  readonly panel: ResolvedSlot<ReadonlyArray<ModelSelection>>;
  readonly council: ResolvedSlot<ReadonlyArray<ModelSelection>>;
}

export const modelTierScopeKey = (scope: ModelTierScope): string => {
  switch (scope.kind) {
    case "global":
      return "global";
    case "project":
      return `project:${scope.projectId}`;
    case "agent":
      return `agent:${scope.agentId}`;
  }
};

export const slotValue = <T>(slot: ResolvedSlot<T>): T | undefined =>
  slot.kind === "set" ? slot.value : undefined;

const UNSET = { kind: "unset" } as const;

const pickLayer = <T>(
  layers: ReadonlyArray<{ readonly source: ModelTierSource; readonly value: T | undefined }>,
): ResolvedSlot<T> => {
  for (const layer of layers) {
    if (layer.value !== undefined) return { kind: "set", value: layer.value, source: layer.source };
  }
  return UNSET;
};

const STACK_OFF: ResolvedModelTiers = {
  enabled: false,
  customRoles: [],
  budget: UNSET,
  sizes: {
    medium: UNSET,
    high: UNSET,
    ultra: UNSET,
  },
  panel: UNSET,
  council: UNSET,
};

export const resolveEffectiveModelTiers = (
  configs: ScopedModelTierConfigs,
  target?: { readonly projectId?: string | undefined; readonly agentId?: string | undefined },
): ResolvedModelTiers => {
  if (!configs.enabled) return STACK_OFF;
  const agentCfg =
    target?.agentId && configs.agents[target.agentId]
      ? normalizeModelTierConfig(configs.agents[target.agentId]!)
      : undefined;
  const projectCfg =
    target?.projectId && configs.projects[target.projectId]
      ? normalizeModelTierConfig(configs.projects[target.projectId]!)
      : undefined;
  const globalCfg = normalizeModelTierConfig(configs.global);

  const layers = <K extends keyof ModelTierConfig>(key: K) => [
    { source: "agent" as const, value: agentCfg?.[key] },
    { source: "project" as const, value: projectCfg?.[key] },
    { source: "global" as const, value: globalCfg[key] },
  ];

  const custom = new Map<string, CustomModelRole & { readonly source: ModelTierSource }>();
  for (const { source, value } of layers("customRoles").reverse()) {
    for (const role of value ?? []) custom.set(role.key, { ...role, source });
  }

  return {
    enabled: true,
    customRoles: [...custom.values()],
    budget: pickLayer(layers("budget")),
    sizes: {
      medium: pickLayer(layers("medium")),
      high: pickLayer(layers("high")),
      ultra: pickLayer(layers("ultra")),
    },
    panel: pickLayer(layers("panel")),
    council: pickLayer(layers("council")),
  };
};

export const formatModelSelection = (sel: ModelSelection): string =>
  `${sel.providerId}/${sel.model}${sel.effort ? ` effort=${sel.effort}` : ""}`;

const firstSet = (
  ...slots: ReadonlyArray<ResolvedSlot<ModelSelection>>
): ResolvedSlot<ModelSelection> => slots.find((slot) => slot.kind === "set") ?? UNSET;

export const resolveSlotForRole = (
  resolved: ResolvedModelTiers,
  role: string,
): ResolvedSlot<ModelSelection> => {
  const { sizes, panel } = resolved;
  if (isTaskRole(role)) return sizes[TASK_ROLE_KEYS[role]];
  if (role === "review") {
    return firstSet(
      panel.kind === "set" && panel.value[0]
        ? { kind: "set", value: panel.value[0], source: panel.source }
        : UNSET,
      sizes.high,
    );
  }
  const custom = resolved.customRoles.find((item) => item.key === role);
  return custom ? { kind: "set", value: custom.selection, source: custom.source } : UNSET;
};

export const resolveModelForRole = (
  resolved: ResolvedModelTiers,
  role: string,
): ModelSelection | undefined => {
  const slot = resolveSlotForRole(resolved, role);
  return slot.kind === "set" ? slot.value : undefined;
};

const TIER_GUIDANCE: Readonly<Record<ModelTierSize, string>> = {
  medium: "everyday workers, lookups, tests, bounded edits",
  high: "complex coding, debugging, design, architecture",
  ultra: "maximum intelligence, rarely used unless strictly required",
};

const formatSeats = (name: string, slot: ResolvedSlot<ReadonlyArray<ModelSelection>>): string =>
  slot.kind === "set" && slot.value.length > 0
    ? `${name}: ${slot.value.map(formatModelSelection).join(", ")} (${slot.source})`
    : `${name}: not set (0 seats)`;

export const formatResolvedModelTiers = (resolved: ResolvedModelTiers): string => {
  if (!resolved.enabled)
    return "The user turned the model stack OFF: role-tier model mappings no longer apply, and every delegated worker runs on your own model unless explicitly overridden.";
  const lines: string[] = [];
  if (resolved.budget.kind === "set") {
    lines.push(`budget: ${resolved.budget.value} (${resolved.budget.source})`);
  }
  for (const size of MODEL_TIER_SIZES) {
    const slot = resolved.sizes[size];
    lines.push(
      slot.kind === "set"
        ? `${size}: ${formatModelSelection(slot.value)} (${slot.source}) - ${TIER_GUIDANCE[size]}`
        : `${size}: not set (runs on your own model) - ${TIER_GUIDANCE[size]}`,
    );
  }
  for (const role of resolved.customRoles) {
    lines.push(
      `${role.key}: ${formatModelSelection(role.selection)} (${role.source}) - ${role.description}`,
    );
  }
  lines.push(formatSeats("panel", resolved.panel), formatSeats("council", resolved.council));
  const unsetSizes = MODEL_TIER_SIZES.filter((size) => resolved.sizes[size].kind === "unset");
  const emptySeats = (["panel", "council"] as const).filter(
    (role) => (slotValue(resolved[role])?.length ?? 0) === 0,
  );
  const unset = [...unsetSizes, ...emptySeats];
  if (unset.length > 0) {
    lines.push(
      `Unset: ${unset.join(", ")}. A single-model tier that is unset runs on your own model. panel and council with 0 seats cannot start until the user adds seats in Settings > Model stack.`,
    );
  }
  return lines.join("\n");
};
