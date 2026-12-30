import { ContextMenu } from "@base-ui/react/context-menu";
import { ChevronRight as ChevronRightIcon, Folder as FolderIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { ThreadId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { AnimatePresence, motion } from "motion/react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { countWorkersByParent } from "@/components/agents/agentWorkers.ts";
import { COMPOSER_ID } from "@/components/shell/composerIds.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { SidebarThreadListSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { focusEditorElement, focusIsLost } from "@/lib/editorReturnFocus.ts";
import { heightReveal } from "@/lib/motion.ts";
import { leavingReturnFocus, useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { focusFirstAvailable, removalNeighbors } from "@/lib/removalFocus.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { collectDelegatedThreadIds, isAgentStarted } from "@/lib/sidebarThreads.ts";
import { isThreadUnread, observeThreads, useSeenMarks } from "@/lib/threadSeen.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { useUnifiedThreads, type UnifiedThreadRow } from "@/lib/useFleetThreads.ts";
import { threadDestination, threadLocation } from "@/lib/workspaceScope.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { DeleteThreadOptions } from "./DeleteThreadDialog.tsx";
import type { RenameThreadTarget } from "./RenameThreadDialog.tsx";
import { SectionHeader } from "./SectionHeader.tsx";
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
import { EMPTY_VIEW_COPY, type TriageView } from "./threadTriageView.ts";
import {
  arrangeRows,
  cloudPatch,
  groupRowsByProject,
  sortRows,
  viewAfterSubject,
} from "./threadListModel.ts";
import {
  LazyConfirmDialog,
  LazyMoveEnvironmentDialog,
  LazyPromoteThreadDialog,
  LazyThreadWorkersModal,
} from "./lazyDialogs.ts";
import { ThreadListDialogs } from "./ThreadListDialogs.tsx";
import { useThreadRowMenu } from "./useThreadRowMenu.ts";

type LiveRow = Extract<UnifiedThreadRow, { readonly kind: "live" }>;

const decodeThreadId = Schema.decodeUnknownSync(ThreadId);

const GROUP_MARK_CLASS =
  "size-[0.9375rem] shrink-0 text-fg-muted transition-colors duration-(--dur-hover) group-hover/project:text-fg-secondary";

const COLLAPSED_PROJECTS_KEY = "scuttle.sidebar.collapsedProjects.v1";

const readCollapsedProjects = (): ReadonlySet<string> => {
  try {
    const raw = localStorage.getItem(COLLAPSED_PROJECTS_KEY);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
};

const writeCollapsedProjects = (ids: ReadonlySet<string>) => {
  try {
    localStorage.setItem(COLLAPSED_PROJECTS_KEY, JSON.stringify([...ids]));
  } catch {
    // Ignore storage errors in restricted environments.
  }
};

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
  onNewThread,
  onSettled,
  newThreadRef,
}: ThreadListProps) {
  const unified = useUnifiedThreads();
  const { cloud, hasMultipleEnvironments } = useFleet();
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const localWorkspaceThreads = useWorkspaceSelector((s) => s.threads);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const projects = useWorkspaceSelector((s) => s.projects);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const threadDelegations = useWorkspaceSelector((s) => s.threadDelegations);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const activeThreadId = useWorkspaceSelector((s) => s.activeThreadId);
  const seenMarks = useSeenMarks();
  const workspaceActions = useWorkspaceActions();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [view] = useState<TriageView>("active");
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
  const [collapsedGroups, setCollapsedGroups] =
    useState<ReadonlySet<string>>(readCollapsedProjects);
  const listRef = useRef<HTMLDivElement | null>(null);

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      writeCollapsedProjects(next);
      return next;
    });
  };

  const loading = unified.loading || workspaceLoading;
  const rows = arrangeRows(
    sortRows(
      unified.rows.filter(
        (row) =>
          filterProjectId === null ||
          (row.kind === "live" && row.thread.projectId === filterProjectId),
      ),
      "recent",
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
    !isAgentStarted(thread) &&
    !agentThreadIds.has(thread.id) &&
    !delegatedThreadIds.has(thread.id) &&
    !isScratchProjectId(projects, thread.projectId);

  const showSkeleton = loading && rows.length === 0 && skeletonHints.openThreads > 0;
  const isEmpty = rows.length === 0 && !loading;
  const groups = groupRowsByProject(
    rows,
    filterProjectId === null ? projects : projects.filter((p) => p.id === filterProjectId),
  );

  useEffect(() => {
    if (loading || filterProjectId !== null || view !== "active") return;
    patchSidebarSkeletonHints({ openThreads: rows.length });
  }, [loading, filterProjectId, view, rows.length]);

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

  const renderRow = (row: UnifiedThreadRow, indented: boolean) => {
    const thread = row.thread;
    const selected = pathname === `/threads/${thread.id}`;
    const local = row.kind === "live" ? row.location === "local" : row.environment === null;
    const hostName = local ? null : row.hostName;
    const hostOffline = row.kind === "live" ? !row.online : row.hostState === "offline";
    const unread =
      !selected &&
      (row.kind === "live"
        ? thread.unreadAt !== undefined || isThreadUnread(row.thread, seenMarks, activeThreadId)
        : thread.unreadAt !== null);
    const promotable = row.kind === "live" && canPromote(row.thread);

    return (
      <li key={`${row.kind}:${row.thread.id}`} data-thread-id={thread.id} className="h-[1.875rem]">
        <ThreadRow
          thread={thread}
          selected={selected}
          unread={unread}
          indented={indented}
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
  };

  return (
    <section aria-labelledby="threads-heading">
      <SectionHeader id="threads-heading" title="Threads" />
      {showSkeleton ? (
        <Skeleton loading label="Loading threads">
          <SidebarThreadListSkeleton count={skeletonHints.openThreads} />
        </Skeleton>
      ) : isEmpty && filterProjectId === null && view === "active" ? (
        <EmptyThreads onNewThread={onNewThread} />
      ) : (
        <ContextMenu.Root onOpenChange={rowMenu.onOpenChange}>
          <ContextMenu.Trigger className="block" {...rowMenu.triggerProps}>
            <div ref={listRef} className="flex flex-col gap-1.5">
              {groups.map((group) => {
                const collapsed = collapsedGroups.has(group.id);
                return (
                  <div key={group.id} className="flex flex-col gap-px">
                    <button
                      type="button"
                      tabIndex={0}
                      aria-expanded={!collapsed}
                      onClick={() => toggleGroupCollapsed(group.id)}
                      className="group/project flex h-7 w-full cursor-pointer items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg-secondary focus-visible:shadow-focus"
                    >
                      {group.isScratch ? (
                        <ProjectMark project={group} className={GROUP_MARK_CLASS} />
                      ) : (
                        <Icon icon={FolderIcon} className={GROUP_MARK_CLASS} />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      {collapsed && (
                        <span className="shrink-0 text-meta text-fg-faint tabular-nums">
                          {group.rows.length}
                        </span>
                      )}
                      <Icon
                        icon={ChevronRightIcon}
                        className={`size-[0.8125rem] shrink-0 text-fg-faint transition-[transform,opacity] duration-150 ease-out ${
                          collapsed
                            ? "opacity-100"
                            : "rotate-90 opacity-0 group-hover/project:opacity-100 group-focus-visible/project:opacity-100"
                        }`}
                      />
                    </button>
                    <AnimatePresence initial={false}>
                      {!collapsed && (
                        <motion.div
                          key={`${group.id}-threads`}
                          {...heightReveal}
                          className="overflow-hidden"
                        >
                          <ul className="flex flex-col gap-px">
                            {group.rows.map((row) => renderRow(row, true))}
                          </ul>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
              {isEmpty && filterProjectId !== null && (
                <p className="px-2 py-2 text-label text-fg-muted">{EMPTY_VIEW_COPY[view]}</p>
              )}
            </div>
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
