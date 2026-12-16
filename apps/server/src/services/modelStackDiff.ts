import {
  formatModelSelection,
  MODEL_TIER_SIZES,
  type ModelSelection,
  ModelTierConfig,
  normalizeModelTierConfig,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const TierScopeKind = Schema.Literals(["global", "project", "agent"]);
type TierScopeKind = typeof TierScopeKind.Type;

export const ModelStackEdit = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["enabled"]),
    before: Schema.Boolean,
    after: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literals(["tiers"]),
    scope: TierScopeKind,
    before: ModelTierConfig,
    after: ModelTierConfig,
  }),
]);
export type ModelStackEdit = typeof ModelStackEdit.Type;
type ToggleEdit = Extract<ModelStackEdit, { readonly kind: "enabled" }>;
type TierEdit = Extract<ModelStackEdit, { readonly kind: "tiers" }>;

const NOT_SET = "not set";

const formatSize = (selection: ModelSelection | undefined): string =>
  selection ? formatModelSelection(selection) : NOT_SET;

const formatSeats = (seats: ReadonlyArray<ModelSelection> | undefined): string =>
  seats && seats.length > 0 ? seats.map(formatModelSelection).join(", ") : "no seats";

/** One line per tier that differs, as "tier: old -> new"; seat lists show only the final list. */
export const diffModelTierConfig = (
  rawBefore: ModelTierConfig,
  rawAfter: ModelTierConfig,
): ReadonlyArray<string> => {
  const before = normalizeModelTierConfig(rawBefore);
  const after = normalizeModelTierConfig(rawAfter);
  const lines: string[] = [];
  if (before.budget !== after.budget)
    lines.push(`budget: ${before.budget ?? NOT_SET} -> ${after.budget ?? NOT_SET}`);

  for (const size of MODEL_TIER_SIZES) {
    const from = formatSize(before[size]);
    const to = formatSize(after[size]);
    if (from !== to) lines.push(`${size}: ${from} -> ${to}`);
  }

  const custom = (config: ModelTierConfig) =>
    new Map(
      config.customRoles?.map((role) => [
        role.key,
        role.name + " / " + formatModelSelection(role.selection) + " (" + role.description + ")",
      ]),
    );
  const oldRoles = custom(before);
  const newRoles = custom(after);
  for (const key of new Set([...oldRoles.keys(), ...newRoles.keys()])) {
    if (oldRoles.get(key) !== newRoles.get(key))
      lines.push(
        key + ": " + (oldRoles.get(key) ?? NOT_SET) + " -> " + (newRoles.get(key) ?? NOT_SET),
      );
  }

  for (const role of ["panel", "council"] as const) {
    const to = formatSeats(after[role]);
    if (formatSeats(before[role]) !== to) lines.push(`${role} is now: ${to}`);
  }

  return lines;
};

export interface ModelStackSection {
  readonly label: string;
  readonly lines: ReadonlyArray<string>;
}

const SCOPE_LABELS: Readonly<Record<TierScopeKind, string>> = {
  global: "Global",
  project: "This project",
  agent: "This agent",
};

const SCOPE_ORDER: ReadonlyArray<TierScopeKind> = ["global", "project", "agent"];

const firstAndLast = <T>(items: ReadonlyArray<T>): readonly [T, T] | null => {
  const first = items[0];
  const last = items.at(-1);
  return first === undefined || last === undefined ? null : [first, last];
};

/**
 * Collapses edits, oldest first, into the net change per scope: the state before the first edit
 * against the state after the last. A role changed and changed back drops out.
 */
export const collapseModelStackEdits = (
  edits: ReadonlyArray<ModelStackEdit>,
): ReadonlyArray<ModelStackSection> => {
  const sections: ModelStackSection[] = [];
  const toggles = firstAndLast(edits.filter((edit): edit is ToggleEdit => edit.kind === "enabled"));
  if (toggles && toggles[0].before !== toggles[1].after)
    sections.push({
      label: "Model stack",
      lines: [toggles[1].after ? "turned on" : "turned off"],
    });

  for (const scope of SCOPE_ORDER) {
    const span = firstAndLast(
      edits.filter((edit): edit is TierEdit => edit.kind === "tiers" && edit.scope === scope),
    );
    if (!span) continue;
    const lines = diffModelTierConfig(span[0].before, span[1].after);
    if (lines.length > 0) sections.push({ label: SCOPE_LABELS[scope], lines });
  }

  return sections;
};

export const formatModelStackNotice = (sections: ReadonlyArray<ModelStackSection>): string => {
  const turnedOff = sections.some(
    (section) => section.label === "Model stack" && section.lines.includes("turned off"),
  );
  const isToggledOff = (section: ModelStackSection) =>
    section.label === "Model stack" && section.lines.includes("turned off");
  const ordered = turnedOff
    ? [...sections.filter(isToggledOff), ...sections.filter((section) => !isToggledOff(section))]
    : sections;
  return [
    "<scuttle_model_stack_changes>",
    turnedOff
      ? "The user turned the model stack OFF, so role-tier model mappings no longer apply; every delegated worker now runs on the agent's own model unless explicitly overridden, and the agent must ignore earlier role-tier mappings from previous turns."
      : "The user changed the model stack since your last turn. Net change (old -> new); it applies to your next delegation, and running workers keep their model:",
    ...ordered.flatMap((section) => [
      `${section.label}:`,
      ...section.lines.map((line) => `- ${line}`),
    ]),
    "</scuttle_model_stack_changes>",
  ].join("\n");
};
