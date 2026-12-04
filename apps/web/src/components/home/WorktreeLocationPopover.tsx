import { Popover } from "@base-ui/react/popover";
import {
  ChevronRight as ChevronRightIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
  Plus as PlusIcon,
  Config as ConfigIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type ReactNode, useState } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import type { ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";
import {
  ACTION_CLASS,
  AttachWorktreeView,
  type Loadable,
  ManageWorktreesView,
  NewWorktreeView,
} from "./WorktreeLocationViews.tsx";

const POPUP_CLASS =
  "w-[min(21rem,calc(100vw-1.5rem))] origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

type View = "main" | "new" | "attach" | "manage";

const locationChipLabel = (thread: ThreadLocationControl["thread"]) =>
  thread.runtime === "worktree" ? `Worktree · ${thread.branch}` : "Local";

function ActionRow({
  icon,
  label,
  hint,
  chevron = false,
  disabled = false,
  onClick,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly chevron?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={ACTION_CLASS}>
      <Icon icon={icon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint !== undefined && <span className="shrink-0 text-meta text-fg-faint">{hint}</span>}
      {chevron && <Icon icon={ChevronRightIcon} className="size-3 shrink-0 text-fg-faint" />}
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

export function WorktreeLocationPopover({ control }: { readonly control: ThreadLocationControl }) {
  const { thread, running, busy } = control;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("main");
  const [status, setStatus] = useState<Loadable<ThreadWorktreeStatus>>({ kind: "idle" });
  const [worktrees, setWorktrees] = useState<Loadable<ReadonlyArray<WorktreeInfo>>>({
    kind: "idle",
  });

  const loadStatus = () => {
    setStatus({ kind: "loading" });
    void getPlatformApi()
      .then((api) => api.getThreadWorktreeStatus(thread.id))
      .then(
        (value) => setStatus({ kind: "ready", value }),
        (error: unknown) =>
          setStatus({ kind: "error", message: describeApiError(error, "Status unavailable.") }),
      );
  };

  const loadWorktrees = () => {
    setWorktrees((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
    void getPlatformApi()
      .then((api) => api.listProjectWorktrees(thread.projectId))
      .then(
        (value) => setWorktrees({ kind: "ready", value }),
        (error: unknown) =>
          setWorktrees({
            kind: "error",
            message: describeApiError(error, "Could not list worktrees."),
          }),
      );
  };

  const openView = (next: View) => {
    setView(next);
    if (next === "attach" || next === "manage") loadWorktrees();
  };

  const finish = (ok: boolean) => {
    if (!ok) return;
    setOpen(false);
    setView("main");
  };

  const worktree = thread.runtime === "worktree";
  const lockedHint = running ? "After this turn" : undefined;
  let body: ReactNode;
  if (view === "new") {
    body = (
      <NewWorktreeView
        busy={busy}
        defaultStartFromOrigin={
          status.kind === "ready" ? status.value.startFromOriginDefault : true
        }
        onBack={() => setView("main")}
        onSubmit={(input) => void control.onMoveToWorktree(input).then(finish)}
      />
    );
  } else if (view === "attach") {
    body = (
      <AttachWorktreeView
        worktrees={worktrees}
        currentPath={worktree ? (thread.worktreePath ?? null) : null}
        busy={busy}
        onBack={() => setView("main")}
        onAttach={(entry) => void control.onAttachWorktree(entry).then(finish)}
      />
    );
  } else if (view === "manage") {
    body = (
      <ManageWorktreesView
        projectId={thread.projectId}
        worktrees={worktrees}
        currentPath={thread.worktreePath ?? null}
        onBack={() => setView("main")}
        onRemoved={loadWorktrees}
      />
    );
  } else {
    body = (
      <>
        <StatusHeader control={control} status={status} />
        <ActionRow
          icon={PlusIcon}
          label="Move to new worktree"
          disabled={busy || running}
          hint={lockedHint}
          chevron
          onClick={() => openView("new")}
        />
        <ActionRow
          icon={FolderIcon}
          label="Attach existing worktree"
          disabled={busy || running}
          chevron
          onClick={() => openView("attach")}
        />
        {worktree && (
          <ActionRow
            icon={MonitorIcon}
            label="Switch to local checkout"
            disabled={busy}
            hint={lockedHint}
            onClick={() => void control.onSwitchToLocal().then(finish)}
          />
        )}
        <div className="my-1 h-px bg-edge" />
        <ActionRow
          icon={ConfigIcon}
          label="Manage worktrees"
          chevron
          onClick={() => openView("manage")}
        />
      </>
    );
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setView("main");
          loadStatus();
        }
      }}
    >
      <Popover.Trigger
        aria-label={`Location: ${locationChipLabel(thread)}`}
        className={pillTriggerClass(
          cn("max-w-[min(18rem,50vw)]", TRAY_YIELDS_FIRST, "min-w-18"),
          "ghost",
        )}
      >
        {busy ? (
          <DotSpinner variant="working" label="Updating location" className="size-[0.8125rem]" />
        ) : (
          <Icon icon={worktree ? GitBranchIcon : MonitorIcon} />
        )}
        <span className="min-w-0 truncate">{locationChipLabel(thread)}</span>
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", running ? "bg-input" : "bg-success")}
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={6} className="z-50 outline-none">
          <Popover.Popup aria-label="Thread location" className={POPUP_CLASS}>
            {body}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
