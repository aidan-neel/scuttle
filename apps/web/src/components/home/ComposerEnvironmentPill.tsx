import type { EnvironmentBinding } from "@scuttle/contracts";
import { EnvironmentPicker } from "@/components/environment/EnvironmentPicker.tsx";
import {
  type LinkedEnvironments,
  useLinkedEnvironments,
} from "@/components/environment/linkedEnvironments.ts";
import type { MoveSubject } from "@/components/environment/MoveEnvironmentDialog.tsx";
import { MoveEnvironmentPicker } from "@/components/environment/MoveEnvironmentPicker.tsx";
import { cn } from "@/lib/utils";
import { TRAY_ICON_CHIP, TRAY_ICON_LABEL, TRAY_YIELDS_NEXT } from "./ComposerContextBar.tsx";

const TRAY_LOOK = {
  variant: "bare",
  marker: "status",
  side: "top",
  align: "start",
  className: cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT, TRAY_ICON_CHIP),
  labelClassName: TRAY_ICON_LABEL,
  onOpenSettings: () => undefined,
} as const;

/** The tray names the machine once there is a choice: a Connect account, or work already elsewhere. */
export const showsEnvironmentPill = (
  linked: LinkedEnvironments,
  binding: EnvironmentBinding | null,
): boolean => binding !== null || linked.kind === "ready";

/** Picks the machine a new thread starts on. */
export function NewThreadEnvironmentPill({
  value,
  onValueChange,
}: {
  readonly value: EnvironmentBinding | null;
  readonly onValueChange: (value: EnvironmentBinding | null) => void;
}) {
  const [linked] = useLinkedEnvironments(true);
  if (!showsEnvironmentPill(linked, value)) return null;

  return (
    <EnvironmentPicker {...TRAY_LOOK} value={value} onValueChange={onValueChange} linked={linked} />
  );
}

/** Names the machine an open thread or bot runs on and moves it to another one. */
export function ThreadEnvironmentPill({ subject }: { readonly subject: MoveSubject }) {
  const [linked] = useLinkedEnvironments(true);
  if (!showsEnvironmentPill(linked, subject.thread.environment ?? null)) return null;

  return <MoveEnvironmentPicker {...TRAY_LOOK} subject={subject} linked={linked} />;
}
