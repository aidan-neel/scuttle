import { X } from "@mynaui/icons-react";
import {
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
import { SettingsGroup, SettingsRow } from "../primitives.tsx";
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
    description: "Lookups, tests and small changes",
  },
  {
    key: "high",
    label: "High",
    description: "Complex coding, debugging and design",
  },
  {
    key: "ultra",
    label: "Ultra",
    description: "The hardest problems",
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
    <SettingsGroup title="Tiers">
      {TIERS.map(({ key, label, description }) => {
        const slot = resolveSlotForRole(resolved, key);
        const source =
          slot.kind === "set" ? inheritedSourceLabel(slot.source, scopeKind, projectName) : null;
        const hasLocalOverride = layer[key] !== undefined;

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
