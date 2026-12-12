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
import { RolePicker } from "./RolePicker.tsx";
import { inheritedSourceLabel } from "./SeatGroupRow.tsx";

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
      <div
        key={role}
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-2"
      >
        <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-x-2">
          <span className="w-25 text-body font-medium text-fg">{label}</span>
          <span className="flex-1 basis-36 text-label text-fg-muted">{descriptions[role]}</span>
          {source && (
            <span
              className="max-w-24 truncate text-meta text-fg-muted"
              title={"Inherited from " + source}
            >
              {source}
            </span>
          )}
        </div>
        <div className="flex max-w-full items-center gap-1">
          <RolePicker
            label={label}
            providers={providers}
            selection={slotValue(slot) ?? null}
            onChange={(next) => onChange(key, next)}
          />
          <div className="w-6 shrink-0">
            {layer[key] && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={"Reset " + label}
                onClick={() => onChange(key, undefined)}
              >
                <Icon icon={X} className="size-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {groups.map(([name, roles]) => (
        <section key={name}>
          <h3 className="bg-fg/[0.035] px-4 py-1.5 text-meta font-medium text-fg-muted">{name}</h3>
          {roles.map(row)}
          {name === "Advanced" && resolved.sizes.xlarge.kind === "set" && row("xlarge")}
        </section>
      ))}
    </>
  );
}
