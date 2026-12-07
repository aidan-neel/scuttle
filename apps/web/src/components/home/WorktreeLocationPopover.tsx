import { Popover } from "@base-ui/react/popover";
import { GitBranch as GitBranchIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight, settleMorphedContent } from "@/components/ui/MorphHeight.tsx";
import { pillTriggerClass } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import type { ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { TRAY_YIELDS_FIRST } from "./ComposerContextBar.tsx";
import { BranchList } from "./SearchList.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";
import { LocationMainView, type LocationView, worktreeMissing } from "./WorktreeLocationMain.tsx";
import {
  AttachWorktreeView,
  LOCATION_POPUP_CLASS,
  LOCATION_POSITIONER,
  type Loadable,
  ManageWorktreesView,
  NewWorktreeView,
  SubViewHeader,
} from "./WorktreeLocationViews.tsx";

const locationChipLabel = (thread: ThreadLocationControl["thread"], missing: boolean) => {
  if (thread.runtime !== "worktree") return `Local · ${thread.branch}`;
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
  const popupRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusAfterSwitchRef = useRef<string | null>(null);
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

  // The row that switched views unmounts, so focus goes to the new view's first row, or back to
  // the row that opened it. The new-worktree form focuses its own field.
  const switchView = (next: LocationView) => {
    if (next === "main") focusAfterSwitchRef.current = `[data-location-view="${view}"]`;
    else if (next === "branch") focusAfterSwitchRef.current = "input";
    else if (next !== "new") focusAfterSwitchRef.current = "[data-roving-item]:not(:disabled)";
    settleMorphedContent(bodyRef.current);
    setView(next);
  };

  useLayoutEffect(() => {
    const selector = focusAfterSwitchRef.current;
    focusAfterSwitchRef.current = null;
    if (selector !== null) popupRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [view]);

  const openView = (next: LocationView) => {
    switchView(next);
    if (next === "attach" || next === "manage") loadWorktrees();
  };

  const backToMain = () => switchView("main");

  const finish = (ok: boolean) => {
    if (!ok) return;
    setOpen(false);
    setView("main");
  };

  let body: ReactNode;
  if (view === "branch") {
    body = (
      <>
        <SubViewHeader title="Switch branch" onBack={backToMain} />
        <BranchList
          branches={control.branches}
          value={thread.branch}
          placeholder="Search branch…"
          disabled={busy}
          onValueChange={control.onBranchChange}
          onPicked={() => finish(true)}
        />
      </>
    );
  } else if (view === "new") {
    body = (
      <NewWorktreeView
        busy={busy}
        defaultStartFromOrigin={
          status.kind === "ready" ? status.value.startFromOriginDefault : true
        }
        onBack={backToMain}
        onSubmit={(input) => void control.onMoveToWorktree(input).then(finish)}
      />
    );
  } else if (view === "attach") {
    body = (
      <AttachWorktreeView
        worktrees={worktrees}
        currentPath={worktree ? (thread.worktreePath ?? null) : null}
        busy={busy}
        onBack={backToMain}
        onAttach={(entry) => void control.onAttachWorktree(entry).then(finish)}
      />
    );
  } else if (view === "manage") {
    body = (
      <ManageWorktreesView
        projectId={thread.projectId}
        worktrees={worktrees}
        currentPath={thread.worktreePath ?? null}
        onBack={backToMain}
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
        onRecreateWorktree={() =>
          void control.onRestoreWorktree().then((ok) => {
            if (ok) loadStatus();
            finish(ok);
          })
        }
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
        className={pillTriggerClass(cn("max-w-[min(22rem,50vw)]", TRAY_YIELDS_FIRST), "bare")}
      >
        {busy ? (
          <DotSpinner variant="working" label="Updating location" className="size-[0.8125rem]" />
        ) : (
          <Icon icon={worktree ? GitBranchIcon : MonitorIcon} />
        )}
        <span title={thread.branch} className="min-w-0 truncate">
          {thread.branch}
        </span>
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            missing ? "bg-warning" : running ? "bg-input" : "bg-success",
          )}
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...LOCATION_POSITIONER}>
          <Popover.Popup
            ref={popupRef}
            aria-label="Thread location"
            onKeyDown={moveRovingFocus}
            className={LOCATION_POPUP_CLASS}
          >
            <MorphHeight>
              <div ref={bodyRef} className="p-1">
                {body}
              </div>
            </MorphHeight>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
