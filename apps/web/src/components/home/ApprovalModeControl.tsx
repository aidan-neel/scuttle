import { Lightning as LightningIcon, ShieldCheck as ShieldCheckIcon } from "@mynaui/icons-react";
import type { RuntimeMode } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { type SegmentOption, SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { RUNTIME_MODE_LABELS } from "@/lib/format.ts";

const OPTIONS: Record<RuntimeMode, SegmentOption<RuntimeMode>> = {
  "approval-required": {
    value: "approval-required",
    label: RUNTIME_MODE_LABELS["approval-required"],
    icon: <Icon icon={ShieldCheckIcon} />,
    hint: "You approve each tool call before it runs.",
  },
  auto: {
    value: "auto",
    label: RUNTIME_MODE_LABELS.auto,
    icon: <Icon icon={LightningIcon} />,
    hint: "Tools run without asking.",
  },
  "full-access": {
    value: "full-access",
    label: RUNTIME_MODE_LABELS["full-access"],
    hint: "Everything runs without asking, outside the sandbox.",
  },
};

// The composer never grants full access; it only shows it for a thread that already has it.
export const approvalModeOptions = (mode: RuntimeMode): ReadonlyArray<RuntimeMode> =>
  mode === "full-access"
    ? ["approval-required", "auto", "full-access"]
    : ["approval-required", "auto"];

export function ApprovalModeControl({
  mode,
  onChange,
}: {
  readonly mode: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-edge py-1.5 pr-1.5 pl-2.5">
      <span className="text-meta font-medium text-fg-muted">Approvals</span>
      <SegmentedControl
        label="Approvals"
        value={mode}
        options={approvalModeOptions(mode).map((value) => OPTIONS[value])}
        onValueChange={(next) => {
          if (next !== mode) onChange(next);
        }}
        className="ml-auto shrink-0"
      />
    </div>
  );
}
