import {
  ChevronLeft as PreviousIcon,
  ChevronRight as NextIcon,
  Copy as CopyIcon,
  EditOne as EditIcon,
} from "@mynaui/icons-react";
import type { TurnMessageVersion } from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

const ACTION_CLASS = "size-6 rounded-chip text-fg-muted";
const STEP_CLASS = "h-6 w-5 rounded-chip text-fg-secondary";

function BarButton({
  icon,
  label,
  className,
  onClick,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly className: string;
  readonly onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      tooltipSide="bottom"
      className={className}
      onClick={onClick}
    >
      <Icon icon={icon} className="size-3.5" />
    </Button>
  );
}

/** Put `group/message` on the message around it, so hovering the bubble shows the bar. */
export function MessageVersionBar({
  versions,
  activeId,
  onSelect,
  onCopy,
  onEdit,
  className,
}: {
  readonly versions: ReadonlyArray<TurnMessageVersion>;
  readonly activeId: string | null;
  readonly onSelect: (version: TurnMessageVersion) => void;
  readonly onCopy: () => void;
  readonly onEdit: () => void;
  readonly className?: string;
}) {
  const ordered = versions.toSorted((a, b) => a.version - b.version);
  const found = ordered.findIndex((version) => version.id === activeId);
  const index = found < 0 ? ordered.length - 1 : found;
  const switchable = ordered.length > 1;

  const step = (by: number) => {
    const next = ordered[(index + by + ordered.length) % ordered.length];
    if (next !== undefined) onSelect(next);
  };

  return (
    <div
      data-pinned={switchable}
      className={cn(
        "flex h-6 items-center justify-end",
        !switchable &&
          "opacity-0 transition-opacity duration-(--dur-hover) ease-hover group-focus-within/message:opacity-100 group-hover/message:opacity-100 focus-within:opacity-100 hover:opacity-100 pointer-coarse:opacity-100",
        className,
      )}
    >
      <BarButton icon={CopyIcon} label="Copy" className={ACTION_CLASS} onClick={onCopy} />
      <BarButton icon={EditIcon} label="Edit" className={ACTION_CLASS} onClick={onEdit} />
      {switchable && (
        <div role="group" aria-label="Versions" className="ml-1.5 flex items-center">
          <BarButton
            icon={PreviousIcon}
            label="Previous version"
            className={STEP_CLASS}
            onClick={() => step(-1)}
          />
          <span
            aria-live="polite"
            className="px-0.5 text-meta font-medium text-fg-secondary tabular-nums"
          >
            {index + 1}/{ordered.length}
          </span>
          <BarButton
            icon={NextIcon}
            label="Next version"
            className={STEP_CLASS}
            onClick={() => step(1)}
          />
        </div>
      )}
    </div>
  );
}
