import { Popover } from "@base-ui/react/popover";
import { GitBranch as GitBranchIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type ReactNode, useEffect, useState } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import type { ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";
import { LocationMainView, type LocationView, worktreeMissing } from "./WorktreeLocationMain.tsx";
import {
  AttachWorktreeView,
  type Loadable,
  ManageWorktreesView,
  NewWorktreeView,
} from "./WorktreeLocationViews.tsx";

const POPUP_CLASS =
  "w-[min(21rem,calc(100vw-1.5rem))] origin-(--transform-origin) rounded-card bg-menu p-1 shadow-menu outline-none transition-[opacity,scale,translate] duration-130 ease-out-quint data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-75 data-starting-style:translate-y-1 data-starting-style:scale-97 data-starting-style:opacity-0";

const locationChipLabel = (thread: ThreadLocationControl["thread"], missing: boolean) => {
  if (thread.runtime !== "worktree") return "Local";
  return missing ? `Worktree missing · ${thread.branch}` : `Worktree · ${thread.branch}`;
};

const fetchStatus = (threadId: string): Promise<Loadable<ThreadWorktreeStatus>> =>
  getPlatformApi()
    .then((api) => api.getThreadWorktreeStatus(threadId))
    .then(
      (value) => ({ kind: "ready", value }) as const,
      (error: unknown) =>
        ({ kind: "error", message: describeApiError(error, "Status unavailable.") }) as const,
    );

export function WorktreeLocationPopover({ control }: { readonly control: ThreadLocationControl }) {
  const { thread, running, busy } = control;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<LocationView>("main");
  const [loaded, setLoaded] = useState<{
    readonly threadId: string;
    readonly status: Loadable<ThreadWorktreeStatus>;
  }>({ threadId: thread.id, status: { kind: "idle" } });
  const [worktrees, setWorktrees] = useState<Loadable<ReadonlyArray<WorktreeInfo>>>({
    kind: "idle",
  });
  const status: Loadable<ThreadWorktreeStatus> =
    loaded.threadId === thread.id ? loaded.status : { kind: "idle" };
  const worktree = thread.runtime === "worktree";
  const missing = worktree && worktreeMissing(status);

  const threadId = thread.id;
  const worktreePath = thread.worktreePath;
  const turnState = thread.status.kind;
  useEffect(() => {
    if (!worktree) return;
    let live = true;
    void fetchStatus(threadId).then((next) => {
      if (live) setLoaded({ threadId, status: next });
    });
    return () => {
      live = false;
    };
  }, [threadId, worktree, worktreePath, turnState]);

  const loadStatus = () => {
    if (status.kind !== "ready") setLoaded({ threadId, status: { kind: "loading" } });
    void fetchStatus(threadId).then((next) => setLoaded({ threadId, status: next }));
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

  const openView = (next: LocationView) => {
    setView(next);
    if (next === "attach" || next === "manage") loadWorktrees();
  };

  const finish = (ok: boolean) => {
    if (!ok) return;
    setOpen(false);
    setView("main");
  };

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
      <LocationMainView
        control={control}
        status={status}
        onOpenView={openView}
        onSwitchToLocal={() => void control.onSwitchToLocal().then(finish)}
      />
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
        aria-label={`Location: ${locationChipLabel(thread, missing)}`}
        className={pillTriggerClass(
          cn("max-w-[min(18rem,50vw)]", TRAY_YIELDS_FIRST, "min-w-[4.5625rem]"),
          "ghost",
        )}
      >
        {busy ? (
          <DotSpinner variant="working" label="Updating location" className="size-[0.8125rem]" />
        ) : (
          <Icon icon={worktree ? GitBranchIcon : MonitorIcon} />
        )}
        <span className="min-w-0 truncate">{locationChipLabel(thread, missing)}</span>
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            missing ? "bg-warning" : running ? "bg-input" : "bg-success",
          )}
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
