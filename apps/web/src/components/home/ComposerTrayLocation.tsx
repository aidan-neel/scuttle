import { GitBranch as GitBranchIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import type { GitBranchInfo } from "@scuttle/contracts";
import { formatLocation } from "@/components/agents/crewModel.ts";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import type { ComposerStatus } from "./ComposerBottomBar.tsx";
import {
  BranchPicker,
  RUNTIMES,
  TRAY_ICON_CHIP,
  TRAY_ICON_LABEL,
  TRAY_YIELDS_FIRST,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { WorktreeLocationPopover } from "./WorktreeLocationPopover.tsx";

const BRANCH_WIDTH = "max-w-[min(22rem,55vw)]";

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
        "inline-flex h-6 items-center gap-1 px-1.5 text-label text-fg-muted",
        className,
      )}
    >
      <Icon icon={icon} className="size-[0.8125rem] shrink-0" />
      <span className={cn("min-w-0 truncate", labelClassName)}>{label}</span>
    </span>
  );
}

function TrayRuntime({
  status,
  disabled,
}: {
  readonly status: ComposerStatus;
  readonly disabled: boolean;
}) {
  if (status.onRuntimeChange === undefined) {
    return (
      <TrayLabel
        icon={status.runtime === "local" ? MonitorIcon : GitBranchIcon}
        label={formatLocation(status.runtime)}
        labelClassName={TRAY_ICON_LABEL}
        className={cn(TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
      />
    );
  }

  return (
    <Picker
      label="Runtime"
      variant="ghost"
      side="top"
      disabled={disabled}
      value={status.runtime}
      options={RUNTIMES}
      onValueChange={status.onRuntimeChange}
      className={cn(TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
      labelClassName={TRAY_ICON_LABEL}
    />
  );
}

function TrayBranch({
  status,
  branch,
  disabled,
}: {
  readonly status: ComposerStatus;
  readonly branch: string;
  readonly disabled: boolean;
}) {
  if (status.onBranchChange === undefined) {
    return (
      <TrayLabel
        icon={GitBranchIcon}
        label={branch}
        className={cn(BRANCH_WIDTH, TRAY_YIELDS_FIRST)}
      />
    );
  }

  const listed = status.branches ?? [];
  const branches: ReadonlyArray<GitBranchInfo> =
    listed.length > 0
      ? listed
      : [{ name: branch, isCurrent: true, isDefault: false, isWorktree: false }];

  return (
    <BranchPicker
      side="top"
      align="start"
      disabled={disabled}
      branches={branches}
      value={branch}
      onValueChange={status.onBranchChange}
      className={cn(BRANCH_WIDTH, TRAY_YIELDS_FIRST)}
    />
  );
}

export function ComposerTrayLocation({ status }: { readonly status: ComposerStatus }) {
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

  const { location, branch } = status;
  const popover = location !== undefined && <WorktreeLocationPopover control={location} />;

  if (status.locationSlot !== undefined) {
    return (
      <>
        {status.locationSlot}
        {popover}
      </>
    );
  }

  const disabled = Boolean(status.disabled || status.busy);
  const worktreeOwnsBranch = location !== undefined && status.runtime === "worktree";

  return (
    <>
      {popover}
      {location === undefined && <TrayRuntime status={status} disabled={disabled} />}
      {branch !== undefined && !worktreeOwnsBranch && (
        <TrayBranch status={status} branch={branch} disabled={disabled} />
      )}
    </>
  );
}
