import type { EnvironmentBinding } from "@scuttle/contracts";
import { EnvironmentPicker } from "@/components/environment/EnvironmentPicker.tsx";
import { useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { useFleet } from "@/lib/fleet.tsx";
import type { LiveMoveSubject } from "@/components/environment/MoveEnvironmentDialog.tsx";
import { MoveEnvironmentPicker } from "@/components/environment/MoveEnvironmentPicker.tsx";
import { cn } from "@/lib/utils";
import { TRAY_ICON_CHIP, TRAY_ICON_LABEL, TRAY_YIELDS_NEXT } from "./ComposerContextBar.tsx";

const TRAY_LOOK = {
  variant: "tray",
  marker: "status",
  side: "top",
  align: "start",
  className: cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT, TRAY_ICON_CHIP),
  labelClassName: TRAY_ICON_LABEL,
  onOpenSettings: () => undefined,
} as const;

export function NewThreadEnvironmentPill({
  value,
  onValueChange,
}: {
  readonly value: EnvironmentBinding | null;
  readonly onValueChange: (value: EnvironmentBinding | null) => void;
}) {
  const { hasMultipleEnvironments } = useFleet();
  const [linked] = useLinkedEnvironments(hasMultipleEnvironments);
  if (!hasMultipleEnvironments) return null;

  return (
    <EnvironmentPicker {...TRAY_LOOK} value={value} onValueChange={onValueChange} linked={linked} />
  );
}

export function ThreadEnvironmentPill({ subject }: { readonly subject: LiveMoveSubject }) {
  const { hasMultipleEnvironments } = useFleet();
  const [linked] = useLinkedEnvironments(hasMultipleEnvironments);
  if (!hasMultipleEnvironments) return null;

  return <MoveEnvironmentPicker {...TRAY_LOOK} subject={subject} linked={linked} />;
}
