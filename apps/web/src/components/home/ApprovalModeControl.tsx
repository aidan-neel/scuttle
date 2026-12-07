import {
  Lightning as LightningIcon,
  Pencil as PencilIcon,
  ShieldCheck as ShieldCheckIcon,
  ShieldCrossed as ShieldCrossedIcon,
} from "@mynaui/icons-react";
import { RuntimeMode } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { type SegmentOption, SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";

export const RUNTIME_MODE_HINTS: Record<RuntimeMode, string> = {
  "approval-required": "Asks before commands and file changes.",
  "auto-accept-edits": "Edits run on their own. Asks before commands.",
  auto: "Routine actions run. Asks when the agent flags a risk.",
  "full-access": "Commands and edits run without asking.",
};

export const RUNTIME_MODE_ICONS = {
  "approval-required": ShieldCheckIcon,
  "auto-accept-edits": PencilIcon,
  auto: LightningIcon,
  "full-access": ShieldCrossedIcon,
} as const satisfies Record<RuntimeMode, unknown>;

const OPTIONS: ReadonlyArray<SegmentOption<RuntimeMode>> = RuntimeMode.literals.map((value) => ({
  value,
  label: RUNTIME_MODE_LABELS[value],
  icon: <Icon icon={RUNTIME_MODE_ICONS[value]} />,
  hint: RUNTIME_MODE_HINTS[value],
}));

export function ApprovalModeControl({
  mode,
  onChange,
}: {
  readonly mode: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const full = mode === "full-access";

  return (
    <div className="space-y-1.5 border-t border-edge px-1.5 pt-2 pb-1.5">
      <div className="flex min-w-0 items-baseline gap-2 px-1">
        <span className="shrink-0 text-meta font-medium text-fg-muted">Approvals</span>
        <span
          data-approvals-hint=""
          className={cn(
            "ml-auto min-w-0 truncate text-meta",
            full ? "text-warning" : "text-fg-faint",
          )}
        >
          {RUNTIME_MODE_HINTS[mode]}
        </span>
      </div>
      <SegmentedControl
        label="Approvals"
        value={mode}
        options={OPTIONS}
        onValueChange={(next) => {
          if (next !== mode) onChange(next);
        }}
      />
    </div>
  );
}
