import { threadDestination } from "@/lib/workspaceScope.ts";
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  CheckCircle as CheckCircleIcon,
  ChevronRight as ChevronRightIcon,
  TrashTwo as TrashTwoIcon,
  Chat as ChatIcon,
  Undo as UndoIcon,
} from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { ContextMenuItem, ContextMenuPopup, ContextMenuSeparator } from "@/components/ui/Menu.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { SwapText } from "@/components/ui/SwapText.tsx";
import { focusIsLost } from "@/lib/editorReturnFocus.ts";
import { heightReveal } from "@/lib/motion";
import { focusFirstAvailable, removalNeighbors } from "@/lib/removalFocus.ts";
import { patchSidebarSkeletonHints, readSidebarSkeletonHints } from "@/lib/skeletonLayout.ts";
import { remToPx } from "@/lib/uiScale.ts";
import { threadProjectMark } from "@/lib/scratchProjects.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { LazyDeleteThreadDialog } from "./lazyDialogs.ts";
import { NavRowLabel } from "./NavRowLabel.tsx";
import { useListWindow } from "./useListWindow.ts";
import { useThreadRowMenu } from "./useThreadRowMenu.ts";

const SETTLED_ROW_HEIGHT_REM = 1.875;

const RESTORED_ROW_FRAMES = 30;

const elementsWith = (attribute: string, root: ParentNode | null | undefined) => [
  ...(root?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? []),
];

interface SettledSectionProps {
  readonly projectId: ProjectId | null;
  readonly newThreadRef: RefObject<HTMLButtonElement | null>;
}

export function SettledSection({ projectId, newThreadRef }: SettledSectionProps) {
  const threads = useWorkspaceSelector((s) => s.threads);
  const projects = useWorkspaceSelector((s) => s.projects);
  const loading = useWorkspaceSelector((s) => s.loading);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const { settleThread, deleteThread } = useWorkspaceActions();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState<Thread | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rowMenu = useThreadRowMenu();
  const [skeletonHints] = useState(readSidebarSkeletonHints);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const done = threads.filter(
    (thread) =>
      thread.settledAt !== undefined &&
      !agentThreadIds.has(thread.id) &&
      (projectId === null || thread.projectId === projectId),
  );

  useEffect(() => {
    if (loading || projectId !== null) return;
    patchSidebarSkeletonHints({ hasSettled: done.length > 0 });
  }, [loading, projectId, done.length]);
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: done.length,
    rowStride: remToPx(SETTLED_ROW_HEIGHT_REM) + 1,
    scrollRef,
    listRef,
    overscan: 6,
    enabled: expanded && done.length > 0,
  });
  const visibleDone = done.slice(startIndex, endIndex);
  const menuThread = done.find((t) => t.id === rowMenu.menuThreadId) ?? null;

  const openThreadById = (threadId: Thread["id"]) => {
    const thread = done.find((item) => item.id === threadId);
    if (thread) void navigate(threadDestination(thread));
  };

  // Unsettling unmounts the row, so focus inside it moves on: next settled row, previous one, then
  // the thread's restored row in the open list once it renders, then New thread.
  const unsettle = (threadId: Thread["id"]) => {
    const rows = elementsWith("data-settled-row", listRef.current);
    const row = rows.find((element) => element.dataset.settledRow === threadId);
    const hadFocus = row?.parentElement?.contains(document.activeElement) === true;
    const neighbors = hadFocus ? removalNeighbors(rows, (element) => element === row) : [];
    focusFirstAvailable(neighbors);
    void settleThread(threadId, false);
    if (!hadFocus || neighbors.length > 0) return;

    focusRestoredRow(threadId, RESTORED_ROW_FRAMES);
  };

  // The restored row can mount a few frames after the settled row leaves on a busy main thread.
  const focusRestoredRow = (threadId: Thread["id"], framesLeft: number) => {
    requestAnimationFrame(() => {
      if (!focusIsLost()) return;
      const restored = elementsWith("data-thread-row", document).find(
        (element) => element.dataset.threadRow === threadId,
      );
      if (restored === undefined && framesLeft > 1) {
        focusRestoredRow(threadId, framesLeft - 1);
        return;
      }

      focusFirstAvailable([restored, newThreadRef.current]);
    });
  };

  const showSettledSkeleton = loading && done.length === 0 && skeletonHints.hasSettled;

  return (
    <>
      {showSettledSkeleton && (
        <div className="shrink-0">
          <Skeleton loading label="Loading settled threads">
            <div className="flex h-[1.875rem] w-full items-center gap-2 rounded-row px-2 text-label text-fg-muted">
              <SkulletSampleMarker />
              <span>Settled</span>
              <span>4</span>
            </div>
          </Skeleton>
        </div>
      )}
      {done.length > 0 && (
        <div className="shrink-0">
          <button
            type="button"
            aria-expanded={expanded}
            tabIndex={0}
            onClick={() => setExpanded((value) => !value)}
            className="flex h-[1.875rem] w-full items-center gap-2 rounded-row pr-2.5 pl-2 text-left text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
          >
            <NavRowLabel icon={CheckCircleIcon} label="Settled" />
            <SwapText swapKey={done.length} className="text-meta text-fg-muted tabular-nums">
              {done.length}
            </SwapText>
            <Icon
              icon={ChevronRightIcon}
              className={`size-[0.8125rem] text-fg-faint transition-transform duration-150 ease-out ${expanded ? "rotate-90" : ""}`}
            />
          </button>
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div key="settled-list" {...heightReveal} className="overflow-hidden">
                <ContextMenu.Root onOpenChange={rowMenu.onOpenChange}>
                  <ContextMenu.Trigger className="block" {...rowMenu.triggerProps}>
                    <div
                      ref={scrollRef}
                      className="scrollbar-none max-h-[min(14rem,35dvh)] overflow-y-auto"
                    >
                      <ul
                        ref={listRef}
                        style={{ paddingTop, paddingBottom }}
                        className="flex flex-col gap-px"
                      >
                        {visibleDone.map((thread) => (
                          <li
                            key={thread.id}
                            data-thread-id={thread.id}
                            className="group/settled flex h-[1.875rem] shrink-0 items-center gap-1 rounded-row pr-1 pl-2 transition-colors duration-100 hover:bg-fg/4"
                          >
                            <button
                              type="button"
                              tabIndex={0}
                              data-settled-row={thread.id}
                              onClick={() => openThreadById(thread.id)}
                              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-row text-left outline-none focus-visible:shadow-focus"
                            >
                              <span className="grid size-5 shrink-0 place-items-center">
                                <ProjectMark
                                  project={threadProjectMark(projects, thread)}
                                  className="size-4.5 rounded-[0.3125rem]"
                                />
                              </span>
                              <span className="min-w-0 flex-1 truncate text-label text-fg-secondary">
                                {thread.title}
                              </span>
                            </button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Unsettle ${thread.title}`}
                              onClick={() => unsettle(thread.id)}
                              className="opacity-0 transition-opacity duration-150 ease-out group-hover/settled:opacity-100 focus-visible:opacity-100"
                            >
                              <Icon icon={UndoIcon} />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </ContextMenu.Trigger>
                  {menuThread !== null && (
                    <ContextMenuPopup label={`${menuThread.title} actions`}>
                      <ContextMenuItem onClick={() => openThreadById(menuThread.id)}>
                        <Icon icon={ChatIcon} className="text-fg-muted" />
                        Open thread
                      </ContextMenuItem>
                      <ContextMenuItem onClick={() => void settleThread(menuThread.id, false)}>
                        <Icon icon={UndoIcon} className="text-fg-muted" />
                        Unsettle thread
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        danger
                        onClick={() => {
                          setDeleting(menuThread);
                          setConfirmOpen(true);
                        }}
                      >
                        <Icon icon={TrashTwoIcon} />
                        Delete thread
                      </ContextMenuItem>
                    </ContextMenuPopup>
                  )}
                </ContextMenu.Root>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
      <LazyMount when={confirmOpen} onDismiss={() => setConfirmOpen(false)}>
        <LazyDeleteThreadDialog
          thread={deleting}
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          onDelete={async (thread, options) => {
            await deleteThread(thread.id, options);
            if (pathname === `/threads/${thread.id}`) void navigate({ to: "/" });
          }}
        />
      </LazyMount>
    </>
  );
}
