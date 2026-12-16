import { X } from "@mynaui/icons-react";
import {
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierSize,
  type ModelTierSource,
  type ProviderSnapshot,
  type ResolvedModelTiers,
  resolveSlotForRole,
  slotValue,
} from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { RolePicker } from "./RolePicker.tsx";
import { InheritedChip, inheritedSourceLabel } from "./stackInheritance.tsx";

const TIERS: ReadonlyArray<{
  readonly key: ModelTierSize;
  readonly label: string;
  readonly description: string;
}> = [
  {
    key: "medium",
    label: "Medium",
    description: "Everyday workers, lookups, tests, and bounded changes",
  },
  {
    key: "high",
    label: "High",
    description: "Complex coding, debugging, design, and architecture",
  },
  {
    key: "ultra",
    label: "Ultra",
    description: "Maximum intelligence for the hardest problems; rarely used unless required",
  },
];

export function TaskRoles({
  providers,
  layer,
  resolved,
  scopeKind,
  projectName,
  onChange,
}: {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly layer: ModelTierConfig;
  readonly resolved: ResolvedModelTiers;
  readonly scopeKind: ModelTierSource;
  readonly projectName: string | undefined;
  readonly onChange: (key: ModelTierSize, selection: ModelSelection | undefined) => void;
}) {
  return (
    <SettingsGroup
      title="Tiers"
      description="Agents pick a tier based on task difficulty. Reserve Ultra for max-intelligence problems."
    >
      {TIERS.map(({ key, label, description }) => {
        const slot = resolveSlotForRole(resolved, key);
        const source =
          slot.kind === "set" ? inheritedSourceLabel(slot.source, scopeKind, projectName) : null;
        const hasLocalOverride = MODEL_TIER_SIZES.includes(key) && layer[key] !== undefined;

        return (
          <SettingsRow
            key={key}
            title={
              <span className="flex min-w-0 items-center gap-2">
                {label}
                {source && <InheritedChip source={source} />}
              </span>
            }
            description={description}
            control={
              <div className="flex items-center gap-0.5">
                <RolePicker
                  label={label}
                  providers={providers}
                  selection={slotValue(slot) ?? null}
                  onChange={(next) => onChange(key, next)}
                />
                <div className="flex w-6 shrink-0 justify-end">
                  {hasLocalOverride && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={"Reset " + label}
                      title="Reset to inherited"
                      onClick={() => onChange(key, undefined)}
                    >
                      <Icon icon={X} className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            }
          />
        );
      })}
    </SettingsGroup>
  );
}
