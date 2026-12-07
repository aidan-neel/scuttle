import {
  ChevronRight as ChevronRightIcon,
  Config as ConfigIcon,
  Danger as DangerIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
  Plus as PlusIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { ThreadWorktreeStatus } from "@scuttle/contracts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";
import { ACTION_CLASS, type Loadable } from "./WorktreeLocationViews.tsx";

export type LocationView = "main" | "branch" | "new" | "attach" | "manage";

export const worktreeMissing = (status: Loadable<ThreadWorktreeStatus>): boolean =>
  status.kind === "ready" && status.value.attached && !status.value.exists;

function ActionRow({
  icon,
  label,
  hint,
  opens,
  disabled = false,
  onClick,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly opens?: LocationView | undefined;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      disabled={disabled}
      onClick={onClick}
      data-location-view={opens}
      data-roving-item
      className={ACTION_CLASS}
    >
      <Icon icon={icon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint !== undefined && (
        <span title={hint} className="max-w-[55%] shrink-0 truncate text-meta text-fg-faint">
          {hint}
        </span>
      )}
      {opens !== undefined && (
        <Icon icon={ChevronRightIcon} className="size-3 shrink-0 text-fg-faint" />
      )}
    </button>
  );
}

function StatusHeader({
  control,
  status,
}: {
  readonly control: ThreadLocationControl;
  readonly status: Loadable<ThreadWorktreeStatus>;
}) {
  const { thread } = control;
  const worktree = thread.runtime === "worktree";
  const ready = status.kind === "ready" ? status.value : null;
  const path = ready?.path ?? (worktree ? (thread.worktreePath ?? thread.cwd) : thread.cwd);
  return (
    <div className="mb-1 flex items-start gap-2 rounded-row bg-(--wash) px-2.5 py-2">
      <Icon
        icon={worktree ? GitBranchIcon : MonitorIcon}
        className="mt-0.5 size-[0.9375rem] shrink-0 text-fg-muted"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5 text-label text-fg">
          <span className="font-medium">{worktree ? "Worktree" : "Local checkout"}</span>
          <span className="truncate font-mono text-meta text-fg-muted">
            {ready?.branch ?? thread.branch}
          </span>
        </div>
        <div title={path} className="truncate font-mono text-[0.6875rem] text-fg-faint">
          {path}
        </div>
      </div>
      {status.kind === "loading" ? (
        <DotSpinner variant="working" label="Checking worktree" className="size-3 text-fg-faint" />
      ) : worktreeMissing(status) ? (
        <span className="shrink-0 rounded-chip bg-warning/12 px-1.5 py-0.5 text-[0.6875rem] font-medium text-warning">
          Missing
        </span>
      ) : ready?.dirty ? (
        <span className="shrink-0 rounded-chip bg-warning/12 px-1.5 py-0.5 text-[0.6875rem] font-medium text-warning">
          Uncommitted
        </span>
      ) : (
        <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success" />
      )}
    </div>
  );
}

export function LocationMainView({
  control,
  status,
  onOpenView,
  onSwitchToLocal,
  onRecreateWorktree,
}: {
  readonly control: ThreadLocationControl;
  readonly status: Loadable<ThreadWorktreeStatus>;
  readonly onOpenView: (view: LocationView) => void;
  readonly onSwitchToLocal: () => void;
  readonly onRecreateWorktree: () => void;
}) {
  const { thread, running, busy } = control;
  const worktree = thread.runtime === "worktree";
  const lockedHint = running ? "After this turn" : undefined;
  const missing = worktree && worktreeMissing(status);
  const restorable = missing && status.kind === "ready" && status.value.restorable;
  return (
    <>
      <StatusHeader control={control} status={status} />
      {missing && (
        <div
          role="alert"
          className="mb-1 flex items-start gap-2 rounded-row bg-warning/12 px-2.5 py-2 text-label text-warning"
        >
          <Icon icon={DangerIcon} className="mt-0.5 size-[0.9375rem] shrink-0" />
          <span>
            {restorable
              ? "Worktree missing — recreate it on its branch, or switch to local."
              : "Worktree missing — move to a new worktree or switch to local."}
          </span>
        </div>
      )}
      {restorable && (
        <ActionRow
          icon={RefreshIcon}
          label="Recreate worktree"
          disabled={busy || running}
          hint={thread.branch}
          onClick={onRecreateWorktree}
        />
      )}
      {!worktree && (
        <ActionRow
          icon={GitBranchIcon}
          label="Switch branch"
          disabled={busy}
          hint={thread.branch}
          opens="branch"
          onClick={() => onOpenView("branch")}
        />
      )}
      <ActionRow
        icon={PlusIcon}
        label="Move to new worktree"
        disabled={busy || running}
        hint={lockedHint}
        opens="new"
        onClick={() => onOpenView("new")}
      />
      <ActionRow
        icon={FolderIcon}
        label="Attach existing worktree"
        disabled={busy || running}
        opens="attach"
        onClick={() => onOpenView("attach")}
      />
      {worktree && (
        <ActionRow
          icon={MonitorIcon}
          label="Switch to local checkout"
          disabled={busy}
          hint={lockedHint}
          onClick={onSwitchToLocal}
        />
      )}
      <div className="my-1 h-px bg-edge" />
      <ActionRow
        icon={ConfigIcon}
        label="Manage worktrees"
        opens="manage"
        onClick={() => onOpenView("manage")}
      />
    </>
  );
}
