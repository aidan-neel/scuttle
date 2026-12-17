import { ContextMenu } from "@base-ui/react/context-menu";
import type { CloudThread, OrganizeThreadInput, Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { countWorkersByParent } from "@/components/agents/agentWorkers.ts";
import { CloudThreadRow } from "@/components/environment/FleetRows.tsx";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SidebarThreadListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { compareIsoAsc, compareIsoDesc } from "@/lib/collections.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { useSidebarCloudThreads } from "@/lib/useFleetThreads.ts";
import { focusEditorElement, focusIsLost } from "@/lib/editorReturnFocus.ts";
import { leavingReturnFocus, useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { focusFirstAvailable, removalNeighbors } from "@/lib/removalFocus.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { collectDelegatedThreadIds, selectSidebarThreads } from "@/lib/sidebarThreads.ts";
import { isThreadUnread, observeThreads, useSeenMarks } from "@/lib/threadSeen.ts";
import { remToPx } from "@/lib/uiScale.ts";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { DeleteThreadOptions } from "./DeleteThreadDialog.tsx";
import type { RenameThreadTarget } from "./RenameThreadDialog.tsx";
import { SectionHeader, type SectionMenuEntry } from "./SectionHeader.tsx";
import type { SettledNotice } from "./SettleToast.tsx";
import type { SnoozeTarget } from "./SnoozeDialog.tsx";
import { ThreadRow } from "./ThreadRow.tsx";
import { type ThreadRowActions, ThreadContextMenuContent } from "./ThreadRowMenu.tsx";
import {
  EMPTY_VIEW_COPY,
  arrangeTriageView,
  TRIAGE_VIEW_OPTIONS,
  type TriageView,
  toTriageView,
  viewAfter,
} from "./threadTriageView.ts";
import {
  LazyDeleteThreadDialog,
  LazyMoveEnvironmentDialog,
  LazyPromoteThreadDialog,
  LazyRenameThreadDialog,
  LazySnoozeDialog,
  LazyThreadWorkersModal,
} from "./lazyDialogs.ts";
import { useListWindow } from "./useListWindow.ts";
import { useThreadRowMenu } from "./useThreadRowMenu.ts";

type ThreadSort = "recent" | "oldest";

const ROW_HEIGHT_REM = 2.25;

const SORT_OPTIONS = [
  { value: "recent", label: "Recent" },
  { value: "oldest", label: "Oldest" },
] as const satisfies ReadonlyArray<{ value: ThreadSort; label: string }>;

const sortThreads = (threads: readonly (Thread | CloudThread)[], sort: ThreadSort) =>
  threads.toSorted((a, b) =>
    sort === "oldest"
      ? compareIsoAsc(a.updatedAt, b.updatedAt)
      : compareIsoDesc(a.updatedAt, b.updatedAt),
  );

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
  const threads = useWorkspaceSelector((s) => s.threads);
  const loading = useWorkspaceSelector((s) => s.loading);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const projects = useWorkspaceSelector((s) => s.projects);
  const selectedProjectId = useWorkspaceSelector((s) => s.selectedProjectId);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const activeThreadId = useWorkspaceSelector((s) => s.activeThreadId);
  const seenMarks = useSeenMarks();
  const {
    settleThread,
    organizeThread,
    renameThread,
    deleteThread,
    interruptTurn,
    loadDelegationLinks,
    loadThreadDetail,
  } = useWorkspaceActions();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [sort, setSort] = useState<ThreadSort>("recent");
  const [view, setView] = useState<TriageView>("active");
  const [snoozing, setSnoozing] = useState<SnoozeTarget | null>(null);
  const markedReadRef = useRef<string | null>(null);
  const [deleting, setDeleting] = useState<Thread | null>(null);
  const [renaming, setRenaming] = useState<RenameThreadTarget | null>(null);
  const [workersThreadId, setWorkersThreadId] = useState<Thread["id"] | null>(null);
  const [workersOpen, setWorkersOpen] = useState(false);
  const [movingThreadId, setMovingThreadId] = useState<Thread["id"] | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [promotingThreadId, setPromotingThreadId] = useState<Thread["id"] | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const rowMenu = useThreadRowMenu();
  const renameFocus = useOpenerReturnFocus();
  const deletePopupRef = useRef<HTMLDivElement | null>(null);
  const leavingRef = useRef(false);
  const [skeletonHints] = useState(readSidebarSkeletonHints);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    void loadDelegationLinks();
  }, [syncEpoch, loadDelegationLinks]);

  useEffect(
    () =>
      preloadWhenIdle(LazyThreadWorkersModal, LazyMoveEnvironmentDialog, LazyPromoteThreadDialog),
    [],
  );

  useEffect(() => {
    observeThreads(threads, activeThreadId);
  }, [threads, activeThreadId]);

  // Opening a thread clears its "Mark as unread" once per visit, so marking the open thread sticks.
  useEffect(() => {
    if (activeThreadId === null || markedReadRef.current === activeThreadId) return;
    const active = threads.find((thread) => thread.id === activeThreadId);
    if (active === undefined) return;
    markedReadRef.current = activeThreadId;
    if (active.unreadAt !== undefined) void organizeThread(active.id, { action: "mark_read" });
  }, [activeThreadId, threads, organizeThread]);

  const delegatedThreadIds = collectDelegatedThreadIds(links, agentWork, threadDelegations);
  const { hasMultipleEnvironments } = useFleet();
  const synced = useSidebarCloudThreads();
  const local = hasMultipleEnvironments
    ? threads.filter((thread) => !thread.remoteThreadId)
    : threads;
  const liveIds = new Set<string>(local.map((thread) => thread.id));
  const extra = filterProjectId === null ? synced.filter((thread) => !liveIds.has(thread.id)) : [];
  const visible = selectSidebarThreads(
    local,
    { agentThreadIds, delegatedThreadIds },
    filterProjectId,
  );
  const rows = arrangeTriageView(sortThreads([...visible, ...extra], sort), view);
  const open = rows.filter((thread): thread is Thread => "projectId" in thread);
  const workerCounts = countWorkersByParent(links, threadDelegations);
  const workersThread = threads.find((thread) => thread.id === workersThreadId);
  const movingThread = threads.find((thread) => thread.id === movingThreadId);
  const promotingThread = threads.find((thread) => thread.id === promotingThreadId);
  const canPromote = (thread: Thread) =>
    !agentThreadIds.has(thread.id) &&
    !delegatedThreadIds.has(thread.id) &&
    !isScratchProjectId(projects, thread.projectId);

  const showSkeleton = loading && rows.length === 0 && skeletonHints.openThreads > 0;
  const isEmpty = rows.length === 0 && !loading;
  const headerOnly = isEmpty && filterProjectId === null && view === "active";

  useEffect(() => {
    if (loading || filterProjectId !== null || view !== "active") return;
    patchSidebarSkeletonHints({ openThreads: open.length });
  }, [loading, filterProjectId, view, open.length]);

  const rowStride = remToPx(ROW_HEIGHT_REM) + 1;
  const idle = open.filter((thread) => thread.status.kind === "idle");
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: rows.length,
    rowStride,
    scrollRef,
    listRef,
    overscan: 8,
    enabled: true,
  });
  const visibleThreads = rows.slice(startIndex, endIndex);
  const menuThread = open.find((t) => t.id === rowMenu.menuThreadId) ?? null;

  const prefetchThreadById = (threadId: Thread["id"]) => {
    void loadThreadDetail(threadId).catch(() => undefined);
  };

  // Settling unmounts the row, so focus inside it moves on first: next row, previous row, New thread.
  const moveFocusPastRow = (threadId: Thread["id"]) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-thread-row]") ?? [])];
    const settled = rows.find((row) => row.dataset.threadRow === threadId);
    if (settled?.parentElement?.contains(document.activeElement) !== true) return;

    const neighbors = removalNeighbors(rows, (row) => row === settled);
    focusFirstAvailable([...neighbors, newThreadRef.current]);
  };

  const rowActions: ThreadRowActions = {
    open: (threadId) => {
      const thread = threads.find((item) => item.id === threadId);
      if (thread) void navigate(threadDestination(thread));
    },
    settle: (thread) => {
      moveFocusPastRow(thread.id);
      void settleThread(thread.id, true);
      onSettled({ id: thread.id, title: thread.title });
    },
    stop: (threadId) => {
      void interruptTurn(threadId);
    },
    remove: setDeleting,
    rename: (thread) => {
      renameFocus.rememberOpener(
        listRef.current?.querySelector<HTMLElement>(`[data-thread-row="${thread.id}"]`) ?? null,
      );
      setRenaming({ id: thread.id, title: thread.title });
    },
    openWorkers: (thread) => {
      setWorkersThreadId(thread.id);
      setWorkersOpen(true);
    },
    moveEnvironment: (thread) => {
      setMovingThreadId(thread.id);
      setMoveOpen(true);
    },
    promoteToBot: (thread) => {
      setPromotingThreadId(thread.id);
      setPromoteOpen(true);
    },
    organize: (thread, input) => {
      if (leavesView(thread, input)) moveFocusPastRow(thread.id);
      void organizeThread(thread.id, input);
    },
    snooze: (thread) => setSnoozing({ id: thread.id, title: thread.title }),
  };

  const leavesView = (thread: Thread, input: OrganizeThreadInput) =>
    viewAfter(thread, input) !== view;

  const snoozeThread = async (threadId: Thread["id"], snoozedUntil: string) => {
    const thread = threads.find((candidate) => candidate.id === threadId);
    const input = { action: "snooze", snoozedUntil } as const;
    if (thread !== undefined && leavesView(thread, input)) moveFocusPastRow(threadId);
    await organizeThread(threadId, input);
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
    idle.length === 0
      ? []
      : [
          { kind: "separator" },
          {
            kind: "action",
            label: "Settle all idle threads",
            onSelect: () => {
              for (const thread of idle) void settleThread(thread.id, true);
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

  // Deleting the open thread leaves for Home, and Base UI would then return focus to the row the
  // dialog opened from, which is gone. Home's composer takes it instead.
  const deleteReturnFocus = {
    popupRef: deletePopupRef,
    finalFocus: () => leavingReturnFocus(deletePopupRef, leavingRef).finalFocus(),
  };

  const confirmDelete = async (thread: Thread, options: DeleteThreadOptions) => {
    const leaving = pathname === `/threads/${thread.id}`;
    leavingRef.current = leaving;
    try {
      await deleteThread(thread.id, options);
    } catch (error) {
      leavingRef.current = false;
      throw error;
    }
    if (!leaving) return;
    await navigate({ to: "/" });
    const composer = document.getElementById(COMPOSER_ID);
    if (composer !== null && focusIsLost()) focusEditorElement(composer);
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
      ) : headerOnly ? null : (
        <ContextMenu.Root onOpenChange={rowMenu.onOpenChange}>
          <ContextMenu.Trigger className="block" {...rowMenu.triggerProps}>
            <ul
              ref={listRef}
              style={{ paddingTop, paddingBottom }}
              className="mt-0.5 flex flex-col gap-px"
            >
              {visibleThreads.map((thread) => {
                if ("bindingVersion" in thread)
                  return <CloudThreadRow key={thread.id} thread={thread} />;
                const selected = pathname === `/threads/${thread.id}`;

                return (
                  <li key={thread.id} data-thread-id={thread.id} className="h-9">
                    <ThreadRow
                      thread={thread}
                      selected={selected}
                      unread={
                        !selected &&
                        (thread.unreadAt !== undefined ||
                          isThreadUnread(thread, seenMarks, activeThreadId))
                      }
                      workerCount={workerCounts.get(thread.id) ?? 0}
                      promotable={canPromote(thread)}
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
          {menuThread !== null && (
            <ThreadContextMenuContent
              thread={menuThread}
              actions={rowActions}
              workerCount={workerCounts.get(menuThread.id) ?? 0}
              promotable={canPromote(menuThread)}
            />
          )}
        </ContextMenu.Root>
      )}
      {workersThread !== undefined && (
        <LazyMount when={workersOpen} onDismiss={() => setWorkersOpen(false)}>
          <LazyThreadWorkersModal
            thread={workersThread}
            open={workersOpen}
            onOpenChange={setWorkersOpen}
          />
        </LazyMount>
      )}
      {movingThread !== undefined && (
        <LazyMount when={moveOpen} onDismiss={() => setMoveOpen(false)}>
          <LazyMoveEnvironmentDialog
            subject={{ kind: "thread", thread: movingThread }}
            open={moveOpen}
            onOpenChange={setMoveOpen}
          />
        </LazyMount>
      )}
      {promotingThread !== undefined && (
        <LazyMount when={promoteOpen} onDismiss={() => setPromoteOpen(false)}>
          <LazyPromoteThreadDialog
            thread={promotingThread}
            open={promoteOpen}
            onOpenChange={setPromoteOpen}
          />
        </LazyMount>
      )}
      <LazyMount when={deleting !== null} onDismiss={() => setDeleting(null)}>
        <LazyDeleteThreadDialog
          thread={deleting}
          open={deleting !== null}
          onOpenChange={(next) => !next && setDeleting(null)}
          onDelete={confirmDelete}
          returnFocus={deleteReturnFocus}
        />
      </LazyMount>
      <LazyMount when={snoozing !== null} onDismiss={() => setSnoozing(null)}>
        <LazySnoozeDialog
          thread={snoozing}
          onOpenChange={(next) => !next && setSnoozing(null)}
          onSnooze={snoozeThread}
        />
      </LazyMount>
      <LazyMount when={renaming !== null} onDismiss={() => setRenaming(null)}>
        <LazyRenameThreadDialog
          thread={renaming}
          onOpenChange={(next) => !next && setRenaming(null)}
          onRename={(threadId, title) => renameThread(threadId, title)}
          returnFocus={renameFocus.returnFocus}
        />
      </LazyMount>
    </section>
  );
}
