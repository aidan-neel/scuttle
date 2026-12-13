import { AgentId, ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelSelection } from "./provider.ts";

export const MODEL_TIER_SIZES = [
  "nano",
  "small",
  "medium",
  "large",
  "xlarge",
  "max",
  "design",
] as const;

export const ModelTierSize = Schema.Literals([...MODEL_TIER_SIZES]);
export type ModelTierSize = typeof ModelTierSize.Type;

export const SPECIALIST_ROLES = ["coding", "debugging", "kernel", "ml"] as const;
export const TASK_ROLE_KEYS = {
  coding: "coding",
  worker: "medium",
  exploration: "nano",
  verification: "small",
  debugging: "debugging",
  design: "design",
  kernel: "kernel",
  ml: "ml",
  hard: "large",
  escalation: "max",
} as const;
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
  coding: Schema.optionalKey(ModelSelection),
  debugging: Schema.optionalKey(ModelSelection),
  kernel: Schema.optionalKey(ModelSelection),
  ml: Schema.optionalKey(ModelSelection),
  nano: Schema.optionalKey(ModelSelection),
  small: Schema.optionalKey(ModelSelection),
  medium: Schema.optionalKey(ModelSelection),
  large: Schema.optionalKey(ModelSelection),
  xlarge: Schema.optionalKey(ModelSelection),
  max: Schema.optionalKey(ModelSelection),
  design: Schema.optionalKey(ModelSelection),
  panel: Schema.optionalKey(Schema.Array(ModelSelection)),
  council: Schema.optionalKey(Schema.Array(ModelSelection)),
});
export type ModelTierConfig = typeof ModelTierConfig.Type;

export const ScopedModelTierConfigs = Schema.Struct({
  global: ModelTierConfig,
  projects: Schema.Record(Schema.String, ModelTierConfig),
  agents: Schema.Record(Schema.String, ModelTierConfig),
  enabled: Schema.Boolean,
});
export type ScopedModelTierConfigs = typeof ScopedModelTierConfigs.Type;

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
  source: Schema.Literals(["vendored", "repo", "personal"]),
  hidden: Schema.Boolean,
  overridesBuiltIn: Schema.optionalKey(Schema.Literals([true])),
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
  readonly specialists: Readonly<
    Record<(typeof SPECIALIST_ROLES)[number], ResolvedSlot<ModelSelection>>
  >;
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
  specialists: { coding: UNSET, debugging: UNSET, kernel: UNSET, ml: UNSET },
  budget: UNSET,
  sizes: {
    nano: UNSET,
    small: UNSET,
    medium: UNSET,
    large: UNSET,
    xlarge: UNSET,
    max: UNSET,
    design: UNSET,
  },
  panel: UNSET,
  council: UNSET,
};

export const resolveEffectiveModelTiers = (
  configs: ScopedModelTierConfigs,
  target?: { readonly projectId?: string | undefined; readonly agentId?: string | undefined },
): ResolvedModelTiers => {
  if (!configs.enabled) return STACK_OFF;
  const agentCfg = target?.agentId ? configs.agents[target.agentId] : undefined;
  const projectCfg = target?.projectId ? configs.projects[target.projectId] : undefined;
  const globalCfg = configs.global;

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
    specialists: {
      coding: pickLayer(layers("coding")),
      debugging: pickLayer(layers("debugging")),
      kernel: pickLayer(layers("kernel")),
      ml: pickLayer(layers("ml")),
    },
    budget: pickLayer(layers("budget")),
    sizes: {
      nano: pickLayer(layers("nano")),
      small: pickLayer(layers("small")),
      medium: pickLayer(layers("medium")),
      large: pickLayer(layers("large")),
      xlarge: pickLayer(layers("xlarge")),
      max: pickLayer(layers("max")),
      design: pickLayer(layers("design")),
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
  const key = isTaskRole(role) ? TASK_ROLE_KEYS[role] : role;
  switch (key) {
    case "coding":
    case "debugging":
    case "kernel":
    case "ml":
      return resolved.specialists[key];
    case "nano":
    case "small":
    case "medium":
    case "large":
    case "xlarge":
    case "max":
    case "design":
      return sizes[key];
    case "fast":
      return firstSet(sizes.nano, sizes.small);
    case "workhorse":
      return firstSet(sizes.medium, sizes.small);
    case "review":
      return firstSet(
        panel.kind === "set" && panel.value[0]
          ? { kind: "set", value: panel.value[0], source: panel.source }
          : UNSET,
        sizes.large,
      );
    default: {
      const custom = resolved.customRoles.find((item) => item.key === role);
      return custom ? { kind: "set", value: custom.selection, source: custom.source } : UNSET;
    }
  }
};

export const resolveModelForRole = (
  resolved: ResolvedModelTiers,
  role: string,
): ModelSelection | undefined => {
  const slot = resolveSlotForRole(resolved, role);
  return slot.kind === "set" ? slot.value : undefined;
};

const formatSeats = (name: string, slot: ResolvedSlot<ReadonlyArray<ModelSelection>>): string =>
  slot.kind === "set" && slot.value.length > 0
    ? `${name}: ${slot.value.map(formatModelSelection).join(", ")} (${slot.source})`
    : `${name}: not set (0 seats)`;

export const formatResolvedModelTiers = (resolved: ResolvedModelTiers): string => {
  if (!resolved.enabled) return "Model stack is off, so every worker runs on your own model.";
  const lines: string[] = [];
  if (resolved.budget.kind === "set") {
    lines.push(`budget: ${resolved.budget.value} (${resolved.budget.source})`);
  }
  for (const size of MODEL_TIER_SIZES) {
    const slot = resolved.sizes[size];
    lines.push(
      slot.kind === "set"
        ? `${size}: ${formatModelSelection(slot.value)} (${slot.source})`
        : `${size}: not set (runs on your own model)`,
    );
  }
  for (const name of TASK_ROLES) {
    const key = TASK_ROLE_KEYS[name];
    if (name !== key) lines.push(name + " uses " + key);
    else if (name !== "design") {
      const slot = resolveSlotForRole(resolved, name);
      lines.push(
        name +
          ": " +
          (slot.kind === "set"
            ? formatModelSelection(slot.value) + " (" + slot.source + ")"
            : "not set (runs on your own model)"),
      );
    }
  }
  for (const role of resolved.customRoles)
    lines.push(
      `${role.key}: ${formatModelSelection(role.selection)} (${role.source}) - ${role.description}`,
    );
  lines.push(formatSeats("panel", resolved.panel), formatSeats("council", resolved.council));
  const unsetSizes = MODEL_TIER_SIZES.filter((size) => resolved.sizes[size].kind === "unset");
  const emptySeats = (["panel", "council"] as const).filter(
    (role) => (slotValue(resolved[role])?.length ?? 0) === 0,
  );
  const unset = [...unsetSizes, ...emptySeats];
  if (unset.length > 0)
    lines.push(
      `Unset: ${unset.join(", ")}. A single-model role that is unset runs on your own model. panel and council with 0 seats cannot start until the user adds seats in Settings > Model stack.`,
    );
  return lines.join("\n");
};
