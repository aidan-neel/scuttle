import { X } from "@mynaui/icons-react";
import {
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierSource,
  type ProviderSnapshot,
  type ResolvedModelTiers,
  type TaskRole,
  TASK_ROLE_KEYS,
  resolveSlotForRole,
  slotValue,
} from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { RolePicker } from "./RolePicker.tsx";
import { InheritedChip, inheritedSourceLabel } from "./stackInheritance.tsx";

const groups = [
  ["General", ["coding", "worker"]],
  ["Investigation", ["exploration", "verification", "debugging"]],
  ["Specialists", ["design", "kernel", "ml"]],
  ["Advanced", ["hard", "escalation"]],
] as const;

const descriptions: Record<TaskRole | "xlarge", string> = {
  coding: "Everyday changes",
  worker: "A bounded implementation task",
  exploration: "Lookups and code search",
  verification: "Tests and checks",
  debugging: "Diagnose failures",
  design: "Interface and interaction design",
  kernel: "Low-level systems",
  ml: "Training and inference",
  hard: "Cross-system problems",
  escalation: "After a hard attempt fails",
  xlarge: "Legacy extra-large assignments",
};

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
  readonly onChange: (
    key: (typeof TASK_ROLE_KEYS)[TaskRole] | "xlarge",
    selection: ModelSelection | undefined,
  ) => void;
}) {
  function row(role: TaskRole | "xlarge") {
    const key = role === "xlarge" ? role : TASK_ROLE_KEYS[role];
    const label =
      role === "ml" ? "ML" : role === "xlarge" ? "XLarge" : role[0]?.toUpperCase() + role.slice(1);
    const slot = resolveSlotForRole(resolved, role);
    const source =
      slot.kind === "set" ? inheritedSourceLabel(slot.source, scopeKind, projectName) : null;

    return (
      <SettingsRow
        key={role}
        title={
          <span className="flex min-w-0 items-center gap-2">
            {label}
            {source && <InheritedChip source={source} />}
          </span>
        }
        description={descriptions[role]}
        control={
          <div className="flex items-center gap-0.5">
            <RolePicker
              label={label}
              providers={providers}
              selection={slotValue(slot) ?? null}
              onChange={(next) => onChange(key, next)}
            />
            <div className="flex w-6 shrink-0 justify-end">
              {layer[key] && (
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
  }

  return (
    <>
      {groups.map(([name, roles]) => (
        <SettingsGroup key={name} title={name}>
          {roles.map(row)}
          {name === "Advanced" && resolved.sizes.xlarge.kind === "set" && row("xlarge")}
        </SettingsGroup>
      ))}
    </>
  );
}
