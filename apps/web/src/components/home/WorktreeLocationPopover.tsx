import { Folder as FolderIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ThreadWorktreeStatus, WorktreeInfo, WorktreeSettings } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { LocationPill, type PillState } from "./LocationPill.tsx";
import { LocationSwitcher } from "./LocationSwitcher.tsx";
import {
  defaultBaseBranch,
  handoffRequest,
  linkedWorktrees,
  type Loadable,
  type NewWorktreeRequest,
  worktreePathPreview,
} from "./locationSwitcherModel.ts";
import { NewWorktreeForm } from "./NewWorktreeForm.tsx";
import { ThreadLocalList, ThreadWorktreeList, worktreeMissing } from "./ThreadLocationLists.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";

const fetchStatus = (threadId: string): Promise<Loadable<ThreadWorktreeStatus>> =>
  getPlatformApi()
    .then((api) => api.getThreadWorktreeStatus(threadId))
    .then(
      (value) => ({ kind: "ready", value }) as const,
      (error: unknown) =>
        ({ kind: "error", message: describeApiError(error, "Status unavailable.") }) as const,
    );

const pillState = (
  control: ThreadLocationControl,
  status: Loadable<ThreadWorktreeStatus>,
): PillState => {
  if (control.busy) return "busy";
  if (control.thread.runtime === "worktree" && worktreeMissing(status)) return "missing";
  return status.kind === "ready" && status.value.dirty ? "dirty" : "ready";
};

const STATE_WORDS: Record<PillState, string> = {
  ready: "",
  dirty: ", uncommitted changes",
  missing: ", worktree missing",
  busy: ", updating",
};

export const locationLabel = (control: ThreadLocationControl, state: PillState) => {
  const where = control.thread.runtime === "worktree" ? "worktree" : "local checkout";
  return `Location: ${control.thread.branch}, ${where}${STATE_WORDS[state]}`;
};

const createBlocked = (control: ThreadLocationControl): string | null => {
  if (control.busy) return "Updating the thread's location…";
  return control.running ? "Available after this turn" : null;
};

export function WorktreeLocationPopover({ control }: { readonly control: ThreadLocationControl }) {
  const { thread } = control;
  const local = thread.runtime === "local";
  const [loaded, setLoaded] = useState<{
    readonly threadId: string;
    readonly status: Loadable<ThreadWorktreeStatus>;
  }>({ threadId: thread.id, status: { kind: "idle" } });
  const [worktrees, setWorktrees] = useState<Loadable<ReadonlyArray<WorktreeInfo>>>({
    kind: "idle",
  });
  const [settings, setSettings] = useState<WorktreeSettings | null>(null);
  const status: Loadable<ThreadWorktreeStatus> =
    loaded.threadId === thread.id ? loaded.status : { kind: "idle" };

  const threadId = thread.id;
  const turnState = thread.status.kind;
  useEffect(() => {
    let live = true;
    void fetchStatus(threadId).then((next) => {
      if (live) setLoaded({ threadId, status: next });
    });
    return () => {
      live = false;
    };
  }, [threadId, thread.runtime, thread.worktreePath, thread.branch, turnState]);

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

  const loadSettings = () => {
    if (settings !== null) return;
    void getPlatformApi()
      .then((api) => api.getWorktreeSettings())
      .then(setSettings, () => undefined);
  };

  const state = pillState(control, status);
  const implicitBase = local
    ? thread.branch
    : (control.branches.find((branch) => branch.isCurrent)?.name ?? null);
  const base = implicitBase ?? defaultBaseBranch(control.branches, thread.branch);
  const uncommitted = local && status.kind === "ready" ? status.value.changedFileCount : 0;
  const startFromOriginDefault =
    status.kind === "ready" ? status.value.startFromOriginDefault : true;
  const createBlockedReason = createBlocked(control);

  const create = (request: NewWorktreeRequest, close: () => void) =>
    void control
      .onMoveToWorktree(handoffRequest(request, implicitBase))
      .then((ok) => ok && close());

  const recreate = (close: () => void) =>
    void control.onRestoreWorktree().then((ok) => {
      if (ok) loadStatus();
      if (ok) close();
    });

  return (
    <LocationSwitcher
      label="Thread location"
      triggerLabel={locationLabel(control, state)}
      trigger={
        <LocationPill icon={local ? MonitorIcon : FolderIcon} label={thread.branch} state={state} />
      }
      currentTab={local ? "local" : "worktree"}
      worktreeCount={worktrees.kind === "ready" ? linkedWorktrees(worktrees.value).length : null}
      createBlockedReason={createBlockedReason}
      onOpen={() => {
        loadStatus();
        loadWorktrees();
        loadSettings();
      }}
      renderList={(view) =>
        view.tab === "local" ? (
          <ThreadLocalList control={control} status={status} worktrees={worktrees} view={view} />
        ) : (
          <ThreadWorktreeList
            control={control}
            status={status}
            worktrees={worktrees}
            view={view}
            base={base}
            createBlockedReason={createBlockedReason}
            onCreateNamed={(name) =>
              create(
                {
                  name,
                  base,
                  startFromOrigin: startFromOriginDefault,
                  bringChanges: uncommitted > 0,
                },
                view.close,
              )
            }
            onRecreate={() => recreate(view.close)}
            onWorktreesChanged={loadWorktrees}
          />
        )
      }
      renderForm={(seed, actions) => (
        <NewWorktreeForm
          seed={seed}
          branches={control.branches}
          defaultBase={base}
          defaultStartFromOrigin={startFromOriginDefault}
          uncommittedCount={uncommitted}
          namePlaceholder="Generated from the thread title"
          pathPreview={(name) =>
            settings === null || status.kind !== "ready"
              ? null
              : worktreePathPreview({
                  root: settings.worktreeRoot,
                  projectPath: status.value.projectRoot,
                  name: name === "" ? thread.title : name,
                })
          }
          submitLabel="Create worktree"
          busy={control.busy}
          onCancel={actions.cancel}
          onSubmit={(request) => create(request, actions.close)}
        />
      )}
    />
  );
}
