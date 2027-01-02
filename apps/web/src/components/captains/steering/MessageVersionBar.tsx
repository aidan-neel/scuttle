import { ChevronLeft as PreviousIcon, ChevronRight as NextIcon } from "@mynaui/icons-react";
import type { TurnMessageVersion } from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

function StepButton({
  icon,
  label,
  onClick,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      tooltipSide="bottom"
      className="h-6 w-5 rounded-chip text-fg-secondary"
      onClick={onClick}
    >
      <Icon icon={icon} className="size-3.5" />
    </Button>
  );
}

/** Steps through the saved versions of a message. A message with one version shows nothing. */
export function MessageVersionBar({
  versions,
  activeId,
  onSelect,
  className,
}: {
  readonly versions: ReadonlyArray<TurnMessageVersion>;
  readonly activeId: string | null;
  readonly onSelect: (version: TurnMessageVersion) => void;
  readonly className?: string;
}) {
  if (versions.length < 2) return null;

  const ordered = versions.toSorted((a, b) => a.version - b.version);
  const found = ordered.findIndex((version) => version.id === activeId);
  const index = found < 0 ? ordered.length - 1 : found;

  const step = (by: number) => {
    const next = ordered[(index + by + ordered.length) % ordered.length];
    if (next !== undefined) onSelect(next);
  };

  return (
    <div role="group" aria-label="Versions" className={cn("flex h-6 items-center", className)}>
      <StepButton icon={PreviousIcon} label="Previous version" onClick={() => step(-1)} />
      <span
        aria-live="polite"
        className="px-0.5 text-meta font-medium text-fg-secondary tabular-nums"
      >
        {index + 1}/{ordered.length}
      </span>
      <StepButton icon={NextIcon} label="Next version" onClick={() => step(1)} />
    </div>
  );
}
