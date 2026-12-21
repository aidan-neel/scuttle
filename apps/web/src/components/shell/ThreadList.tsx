import { ContextMenu } from "@base-ui/react/context-menu";
import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { ThreadId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { countWorkersByParent } from "@/components/agents/agentWorkers.ts";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SidebarThreadListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { focusEditorElement, focusIsLost } from "@/lib/editorReturnFocus.ts";
import { leavingReturnFocus, useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { focusFirstAvailable, removalNeighbors } from "@/lib/removalFocus.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { collectDelegatedThreadIds } from "@/lib/sidebarThreads.ts";
import { isThreadUnread, observeThreads, useSeenMarks } from "@/lib/threadSeen.ts";
import { remToPx } from "@/lib/uiScale.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { useUnifiedThreads, type UnifiedThreadRow } from "@/lib/useFleetThreads.ts";
import { threadDestination, threadLocation } from "@/lib/workspaceScope.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { DeleteThreadOptions } from "./DeleteThreadDialog.tsx";
import type { RenameThreadTarget } from "./RenameThreadDialog.tsx";
import { SectionHeader, type SectionMenuEntry } from "./SectionHeader.tsx";
import { EmptyThreads } from "./SidebarEmptyState.tsx";
import type { SettledNotice } from "./SettleToast.tsx";
import type { SnoozeTarget } from "./SnoozeDialog.tsx";
import { ThreadRow } from "./ThreadRow.tsx";
import { useLiveThreads } from "./useLiveThreads.ts";
import { useStableThreadRowActions } from "./useStableThreadRowActions.ts";
import {
  isCloudThread,
  type ThreadRowActions,
  ThreadContextMenuContent,
} from "./ThreadRowMenu.tsx";
import {
  EMPTY_VIEW_COPY,
  TRIAGE_VIEW_OPTIONS,
  type TriageView,
  toTriageView,
} from "./threadTriageView.ts";
import {
  arrangeRows,
  cloudPatch,
  sortRows,
  type ThreadSort,
  viewAfterSubject,
} from "./threadListModel.ts";
import {
  LazyConfirmDialog,
  LazyMoveEnvironmentDialog,
  LazyPromoteThreadDialog,
  LazyThreadWorkersModal,
} from "./lazyDialogs.ts";
import { ThreadListDialogs } from "./ThreadListDialogs.tsx";
import { useListWindow } from "./useListWindow.ts";
import { useThreadRowMenu } from "./useThreadRowMenu.ts";

type LiveRow = Extract<UnifiedThreadRow, { readonly kind: "live" }>;

const ROW_HEIGHT_REM = 2.25;
const decodeThreadId = Schema.decodeUnknownSync(ThreadId);

const SORT_OPTIONS = [
  { value: "recent", label: "Recent" },
  { value: "oldest", label: "Oldest" },
] as const satisfies ReadonlyArray<{ value: ThreadSort; label: string }>;

interface ThreadListProps {
  readonly filterProjectId: ProjectId | null;
  readonly onFilterChange: (projectId: ProjectId | null) => void;
  readonly onNewThread: () => void;
  readonly onSettled: (notice: SettledNotice) => void;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly newThreadRef: RefObject<HTMLButtonElement | null>;
}

export function ThreadList({
  filterProjectId,
  onFilterChange,
  onNewThread,
  onSettled,
  scrollRef,
  newThreadRef,
}: ThreadListProps) {
  const unified = useUnifiedThreads();
  const { cloud, hasMultipleEnvironments } = useFleet();
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const localWorkspaceThreads = useWorkspaceSelector((s) => s.threads);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const projects = useWorkspaceSelector((s) => s.projects);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const activeThreadId = useWorkspaceSelector((s) => s.activeThreadId);
  const seenMarks = useSeenMarks();
  const workspaceActions = useWorkspaceActions();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [view, setView] = useState<TriageView>("active");
  const [snoozing, setSnoozing] = useState<SnoozeTarget | null>(null);
  const markedReadRef = useRef<string | null>(null);
  const [deleting, setDeleting] = useState<UnifiedThreadRow | null>(null);
  const [renaming, setRenaming] = useState<{
    readonly row: UnifiedThreadRow;
    readonly target: RenameThreadTarget;
  } | null>(null);
  const [workersRow, setWorkersRow] = useState<LiveRow | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);
  const [movingRow, setMovingRow] = useState<UnifiedThreadRow | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [promotingRow, setPromotingRow] = useState<LiveRow | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const rowMenu = useThreadRowMenu();
  const renameFocus = useOpenerReturnFocus();
  const deletePopupRef = useRef<HTMLDivElement | null>(null);
  const leavingRef = useRef(false);
  const [skeletonHints] = useState(readSidebarSkeletonHints);
  const listRef = useRef<HTMLUListElement | null>(null);

  const loading = unified.loading || workspaceLoading;
  const rows = arrangeRows(
    sortRows(
      unified.rows.filter(
        (row) =>
          filterProjectId === null ||
          (row.kind === "live" && row.thread.projectId === filterProjectId),
      ),
      sort,
    ),
    view,
  );
  const liveRow = (threadId: string) =>
    rows.find((row): row is LiveRow => row.kind === "live" && row.thread.id === threadId);
  const actionsOf = (row: LiveRow) =>
    row.location === "remote" ? row.controller.actions : workspaceActions;
  const liveThreads = useLiveThreads(localWorkspaceThreads, unified.rows);

  useEffect(() => {
    void workspaceActions.loadDelegationLinks();
  }, [syncEpoch, workspaceActions.loadDelegationLinks]);

  useEffect(
    () =>
      preloadWhenIdle(
        LazyThreadWorkersModal,
        LazyMoveEnvironmentDialog,
        LazyPromoteThreadDialog,
        LazyConfirmDialog,
      ),
    [],
  );

  useEffect(() => {
    observeThreads(liveThreads, activeThreadId);
  }, [liveThreads, activeThreadId]);

  useEffect(() => {
    if (activeThreadId === null || markedReadRef.current === activeThreadId) return;
    const active = unified.rows.find((row) => row.thread.id === activeThreadId);
    if (active === undefined) return;
    markedReadRef.current = activeThreadId;
    if (active.kind === "live") {
      if (active.thread.unreadAt !== undefined) {
        void actionsOf(active).organizeThread(active.thread.id, { action: "mark_read" });
      }
      return;
    }
    if (active.thread.unreadAt !== null) {
      void cloud?.updateCloudThread(active.thread.id, { unreadAt: null }).catch(() => undefined);
    }
  });

  const delegatedThreadIds = collectDelegatedThreadIds(links, agentWork, threadDelegations);
  const workerCounts = countWorkersByParent(links, threadDelegations);
  const promotingThread = promotingRow?.kind === "live" ? promotingRow.thread : null;
  const canPromote = (thread: Thread) =>
    !agentThreadIds.has(thread.id) &&
    !delegatedThreadIds.has(thread.id) &&
    !isScratchProjectId(projects, thread.projectId);

  const showSkeleton = loading && rows.length === 0 && skeletonHints.openThreads > 0;
  const isEmpty = rows.length === 0 && !loading;

  useEffect(() => {
    if (loading || filterProjectId !== null || view !== "active") return;
    patchSidebarSkeletonHints({ openThreads: rows.length });
  }, [loading, filterProjectId, view, rows.length]);

  const rowStride = remToPx(ROW_HEIGHT_REM) + 1;
  const idleRows = rows.filter(
    (row): row is LiveRow => row.kind === "live" && row.thread.status.kind === "idle",
  );
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: rows.length,
    rowStride,
    scrollRef,
    listRef,
    overscan: 8,
    enabled: true,
  });
  const visibleRows = rows.slice(startIndex, endIndex);
  const menuRow = rows.find((row) => row.thread.id === rowMenu.menuThreadId) ?? null;

  const prefetchThreadById = (threadId: string) => {
    const row = liveRow(threadId);
    if (row === undefined) return;
    void actionsOf(row)
      .loadThreadDetail(threadId)
      .catch(() => undefined);
  };

  const moveFocusPastRow = (threadId: string) => {
    const elements = [
      ...(listRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") ?? []),
    ];
    const settled = elements.find((row) => row.dataset.threadRow === threadId);
    if (settled?.parentElement?.contains(document.activeElement) !== true) return;

    const neighbors = removalNeighbors(elements, (row) => row === settled);
    focusFirstAvailable([...neighbors, newThreadRef.current]);
  };

  const settleRow = (row: UnifiedThreadRow) => {
    if (row.kind === "cloud") {
      void cloud
        ?.updateCloudThread(row.thread.id, { settledAt: new Date().toISOString() })
        .catch(() => undefined);
      return;
    }
    void actionsOf(row).settleThread(row.thread.id, true);
  };

  const currentRowActions: ThreadRowActions = {
    open: (threadId) => {
      const row = rows.find((item) => item.thread.id === threadId);
      if (row === undefined) return;
      void navigate(
        isCloudThread(row.thread) ? threadLocation(row.thread.id) : threadDestination(row.thread),
      );
    },
    settle: (thread) => {
      const row = rows.find((item) => item.thread.id === thread.id);
      if (row === undefined) return;
      moveFocusPastRow(thread.id);
      settleRow(row);
      onSettled({ id: thread.id, title: thread.title });
    },
    stop: (thread) => {
      const row = liveRow(thread.id);
      if (row !== undefined) void actionsOf(row).interruptTurn(thread.id);
    },
    remove: (thread) => {
      const row = rows.find((item) => item.thread.id === thread.id);
      if (row !== undefined) setDeleting(row);
    },
    rename: (thread) => {
      const row = rows.find((item) => item.thread.id === thread.id);
      if (row === undefined) return;
      renameFocus.rememberOpener(
        listRef.current?.querySelector<HTMLElement>(`[data-thread-row="${thread.id}"]`) ?? null,
      );
      setRenaming({ row, target: { id: decodeThreadId(thread.id), title: thread.title } });
    },
    openWorkers: (thread) => {
      const row = liveRow(thread.id);
      if (row === undefined) return;
      setWorkersRow(row);
      setWorkersOpen(true);
    },
    moveEnvironment: (thread) => {
      const row = rows.find((item) => item.thread.id === thread.id);
      if (row === undefined) return;
      setMovingRow(row);
      setMoveOpen(true);
    },
    promoteToBot: (thread) => {
      const row = liveRow(thread.id);
      if (row === undefined) return;
      setPromotingRow(row);
      setPromoteOpen(true);
    },
    organize: (thread, input) => {
      const row = rows.find((item) => item.thread.id === thread.id);
      if (row === undefined) return;
      if (viewAfterSubject(thread, input) !== view) moveFocusPastRow(thread.id);
      if (row.kind === "cloud") {
        const patch = cloudPatch(input, new Date().toISOString());
        if (patch !== null)
          void cloud?.updateCloudThread(row.thread.id, patch).catch(() => undefined);
        return;
      }
      void actionsOf(row).organizeThread(row.thread.id, input);
    },
    snooze: (thread) => setSnoozing({ id: thread.id, title: thread.title }),
  };
  const rowActions = useStableThreadRowActions(currentRowActions);

  const snoozeThread = async (threadId: string, snoozedUntil: string) => {
    const row = liveRow(threadId);
    const input = { action: "snooze", snoozedUntil } as const;
    if (row !== undefined && viewAfterSubject(row.thread, input) !== view) {
      moveFocusPastRow(threadId);
    }
    if (row !== undefined) await actionsOf(row).organizeThread(threadId, input);
  };

  const projectToggle: ReadonlyArray<SectionMenuEntry> =
    filterProjectId === null && selectedProjectId === null
      ? []
      : [
          {
            kind: "toggle",
            label: "Only selected project",
            checked: filterProjectId !== null,
            onCheckedChange: (checked) => onFilterChange(checked ? selectedProjectId : null),
          },
        ];
  const settleIdle: ReadonlyArray<SectionMenuEntry> =
    idleRows.length === 0
      ? []
      : [
          { kind: "separator" },
          {
            kind: "action",
            label: "Settle all idle threads",
            onSelect: () => {
              for (const row of idleRows) settleRow(row);
            },
          },
        ];
  const menu: ReadonlyArray<SectionMenuEntry> = [
    { kind: "action", label: "New thread", onSelect: onNewThread },
    { kind: "separator" },
    ...projectToggle,
    {
      kind: "choice",
      label: "Show",
      value: view,
      options: TRIAGE_VIEW_OPTIONS,
      onValueChange: (value) => setView(toTriageView(value)),
    },
    {
      kind: "choice",
      label: "Sort by",
      value: sort,
      options: SORT_OPTIONS,
      onValueChange: (value) => setSort(value === "oldest" ? "oldest" : "recent"),
    },
    ...settleIdle,
  ];

  const deleteReturnFocus = {
    popupRef: deletePopupRef,
    finalFocus: () => leavingReturnFocus(deletePopupRef, leavingRef).finalFocus(),
  };

  const finishDelete = async (threadId: string) => {
    if (pathname !== `/threads/${threadId}`) return;
    await navigate({ to: "/" });
    const composer = document.getElementById(COMPOSER_ID);
    if (composer !== null && focusIsLost()) focusEditorElement(composer);
  };

  const confirmDelete = async (row: LiveRow, options: DeleteThreadOptions) => {
    leavingRef.current = pathname === `/threads/${row.thread.id}`;
    try {
      await actionsOf(row).deleteThread(row.thread.id, options);
    } catch (error) {
      leavingRef.current = false;
      throw error;
    }
    await finishDelete(row.thread.id);
  };

  const confirmCloudDelete = async (row: Extract<UnifiedThreadRow, { kind: "cloud" }>) => {
    await cloud?.deleteCloudThread(row.thread.id);
    await finishDelete(row.thread.id);
  };

  return (
    <section aria-labelledby="threads-heading">
      <SectionHeader
        id="threads-heading"
        title="Threads"
        addLabel="New thread"
        onAdd={onNewThread}
        menu={menu}
      />
      {showSkeleton ? (
        <Skeleton loading label="Loading threads">
          <SidebarThreadListSkeleton count={skeletonHints.openThreads} />
        </Skeleton>
      ) : isEmpty && filterProjectId === null && view === "active" ? (
        <EmptyThreads onNewThread={onNewThread} />
      ) : (
        <ContextMenu.Root onOpenChange={rowMenu.onOpenChange}>
          <ContextMenu.Trigger className="block" {...rowMenu.triggerProps}>
            <ul
              ref={listRef}
              style={{ paddingTop, paddingBottom }}
              className="mt-0.5 flex flex-col gap-px"
            >
              {visibleRows.map((row) => {
                const thread = row.thread;
                const selected = pathname === `/threads/${thread.id}`;
                const local =
                  row.kind === "live" ? row.location === "local" : row.environment === null;
                const hostName = local ? null : row.hostName;
                const hostOffline = row.kind === "live" ? !row.online : row.hostState === "offline";
                const unread =
                  !selected &&
                  (row.kind === "live"
                    ? thread.unreadAt !== undefined ||
                      isThreadUnread(row.thread, seenMarks, activeThreadId)
                    : thread.unreadAt !== null);
                const promotable = row.kind === "live" && canPromote(row.thread);

                return (
                  <li
                    key={`${row.kind}:${row.thread.id}`}
                    data-thread-id={thread.id}
                    className="h-9"
                  >
                    <ThreadRow
                      thread={thread}
                      selected={selected}
                      unread={unread}
                      workerCount={row.kind === "live" ? (workerCounts.get(thread.id) ?? 0) : 0}
                      promotable={promotable}
                      hostName={hostName}
                      hostOffline={hostOffline}
                      showHost={hasMultipleEnvironments && hostName !== null}
                      showMove={hasMultipleEnvironments}
                      actions={rowActions}
                      onPrefetch={prefetchThreadById}
                    />
                  </li>
                );
              })}
              {isEmpty && (
                <li className="px-2 py-2 text-label text-fg-muted">{EMPTY_VIEW_COPY[view]}</li>
              )}
            </ul>
          </ContextMenu.Trigger>
          {menuRow !== null && (
            <ThreadContextMenuContent
              thread={menuRow.thread}
              actions={rowActions}
              workerCount={menuRow.kind === "live" ? (workerCounts.get(menuRow.thread.id) ?? 0) : 0}
              promotable={menuRow.kind === "live" && canPromote(menuRow.thread)}
              showMove={hasMultipleEnvironments}
            />
          )}
        </ContextMenu.Root>
      )}
      <ThreadListDialogs
        workersRow={workersRow}
        workersOpen={workersOpen}
        onWorkersOpenChange={setWorkersOpen}
        movingRow={movingRow}
        moveOpen={moveOpen}
        onMoveOpenChange={setMoveOpen}
        promotingThread={promotingThread}
        promoteOpen={promoteOpen}
        onPromoteOpenChange={setPromoteOpen}
        deleting={deleting}
        onDeletingChange={setDeleting}
        onConfirmDelete={confirmDelete}
        onConfirmCloudDelete={confirmCloudDelete}
        deleteReturnFocus={deleteReturnFocus}
        snoozing={snoozing}
        onSnoozingChange={setSnoozing}
        onSnooze={snoozeThread}
        renaming={renaming}
        onRenamingChange={() => setRenaming(null)}
        onRename={(row, title) =>
          row.kind === "cloud"
            ? cloud?.updateCloudThread(row.thread.id, { title })
            : actionsOf(row).renameThread(row.thread.id, title)
        }
        renameReturnFocus={renameFocus.returnFocus}
      />
    </section>
  );
}
