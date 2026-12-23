import { Folder as FolderIcon, Monitor as MonitorIcon } from "@mynaui/icons-react";
import { resourceValue } from "@scuttle/client-runtime";
import type { ThreadWorktreeStatus } from "@scuttle/contracts";
import { useEffect } from "react";
import { isPendingThreadId } from "@/components/thread/pendingThread.ts";
import { useResource } from "@/lib/resourceCache.ts";
import { useWorktreeResources, SETTINGS_KEY, toLoadable } from "@/lib/worktreeResources.ts";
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
  const {
    threadStatusCache,
    projectWorktreesCache,
    worktreeSettingsCache,
    syncThreadWorktreeStatus,
    prefetchWorktreeData,
    warmWorktreeData,
  } = useWorktreeResources();
  const { thread } = control;
  const local = thread.runtime === "local";
  const threadId = thread.id;
  const turnState = thread.status.kind;
  const status = toLoadable(useResource(threadStatusCache, threadId, { enabled: false }));
  const worktrees = toLoadable(
    useResource(projectWorktreesCache, thread.projectId, { enabled: false }),
  );
  const settingsState = useResource(worktreeSettingsCache, SETTINGS_KEY, { enabled: false });
  const settings = resourceValue(settingsState) ?? null;

  const loadStatus = () => {
    threadStatusCache.invalidate(threadId);
    threadStatusCache.refresh(threadId);
  };

  // The status changes with the checkout and after each turn; remounting an unchanged thread reuses fresh cache.
  const checkoutSignature = `${thread.runtime}:${thread.worktreePath ?? ""}:${thread.branch}:${turnState}`;
  useEffect(() => {
    if (isPendingThreadId(threadId)) return;
    syncThreadWorktreeStatus(threadId, checkoutSignature);
  }, [threadId, checkoutSignature]);

  const loadWorktrees = () => projectWorktreesCache.refresh(thread.projectId);

  const state = pillState(control, status);
  const implicitBase = local
    ? thread.branch
    : (control.branches.find((branch) => branch.isCurrent)?.name ?? null);
  const base = implicitBase ?? defaultBaseBranch(control.branches, thread.branch);
  const uncommitted = local && status.kind === "ready" ? status.value.changedFileCount : 0;
  const startFromOriginDefault =
    status.kind === "ready" ? status.value.startFromOriginDefault : true;
  const createBlockedReason = createBlocked(control);

  const create = (request: NewWorktreeRequest, close: () => void) => {
    close();
    void control.onMoveToWorktree(handoffRequest(request, implicitBase));
  };

  const recreate = (close: () => void) => {
    close();
    void control.onRestoreWorktree().then((ok) => ok && loadStatus());
  };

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
        if (!isPendingThreadId(threadId)) prefetchWorktreeData(thread.projectId, threadId);
      }}
      onWarm={() => {
        if (!isPendingThreadId(threadId)) warmWorktreeData(thread.projectId, threadId);
        control.onWarm();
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
