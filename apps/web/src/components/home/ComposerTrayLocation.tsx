import { GitBranch as GitBranchIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import { formatLocation } from "@/components/agents/crewModel.ts";
import { COMPOSER_CONTROL } from "@/components/ui/composerControl.ts";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import type { ComposerStatus } from "./ComposerBottomBar.tsx";
import {
  TRAY_ICON_CHIP,
  TRAY_ICON_LABEL,
  TRAY_YIELDS_FIRST,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { WorktreeLocationPopover } from "./WorktreeLocationPopover.tsx";

function TrayLabel({
  icon,
  label,
  title = label,
  labelClassName,
  className,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly title?: string;
  readonly labelClassName?: string;
  readonly className: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        COMPOSER_CONTROL,
        "inline-flex items-center gap-1.5 text-label text-fg-muted",
        className,
      )}
    >
      <Icon icon={icon} className="size-4 shrink-0" />
      <span className={cn("min-w-0 truncate", labelClassName)}>{label}</span>
    </span>
  );
}

export function ComposerTrayLocation({ status }: { readonly status: ComposerStatus }) {
  if (status.scratch === true) return null;

  if (status.gitRepo === false) {
    return (
      <TrayLabel
        icon={MonitorIcon}
        label="Local folder"
        title="Not a Git repository: threads run directly in this folder."
        labelClassName={TRAY_ICON_LABEL}
        className={cn(TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
      />
    );
  }

  if (status.locationSlot !== undefined) return status.locationSlot;

  if (status.location !== undefined) return <WorktreeLocationPopover control={status.location} />;

  const runtime = formatLocation(status.runtime);
  return (
    <TrayLabel
      icon={status.runtime === "local" ? MonitorIcon : GitBranchIcon}
      label={status.branch ?? runtime}
      title={status.branch === undefined ? runtime : `${runtime} · ${status.branch}`}
      className={cn("max-w-[min(22rem,50vw)]", TRAY_YIELDS_FIRST)}
    />
  );
}
