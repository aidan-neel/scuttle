import { Lightning as LightningIcon, ShieldCheck as ShieldCheckIcon } from "@mynaui/icons-react";
import type { RuntimeMode } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { TRAY_ICON_LABEL } from "./ComposerContextBar.tsx";

export const toggleRuntimeMode = (mode: RuntimeMode): RuntimeMode =>
  mode === "approval-required" ? "auto" : "approval-required";

const HINTS: Record<RuntimeMode, string> = {
  auto: "Tools run without asking. Click to approve each tool call first.",
  "approval-required": "You approve each tool call before it runs. Click to let tools run.",
  "full-access": "Everything runs without asking. Click to approve each tool call first.",
};

interface RuntimeModeChipProps {
  readonly mode: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
  readonly disabled?: boolean;
}

export function RuntimeModeChip({ mode, onChange, disabled = false }: RuntimeModeChipProps) {
  const asking = mode === "approval-required";
  return (
    <Tooltip content={HINTS[mode]}>
      <button
        type="button"
        tabIndex={0}
        aria-pressed={asking}
        aria-label={`Approvals: ${RUNTIME_MODE_LABELS[mode]}`}
        disabled={disabled}
        onClick={() => onChange(toggleRuntimeMode(mode))}
        className={pillTriggerClass("min-w-7 shrink", "ghost")}
      >
        <Icon icon={asking ? ShieldCheckIcon : LightningIcon} />
        <span className={cn("min-w-0 truncate leading-[1.125rem]", TRAY_ICON_LABEL)}>
          {RUNTIME_MODE_LABELS[mode]}
        </span>
      </button>
    </Tooltip>
  );
}
