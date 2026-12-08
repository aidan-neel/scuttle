import type { Thread, ThreadTurn } from "@scuttle/contracts";
import type { ApprovalId } from "@scuttle/shared/ids";
import { type ReactNode, useLayoutEffect, useReducer, useRef } from "react";
import { flushSync } from "react-dom";
import { FloatingSimulatorLayer } from "@/components/device/FloatingSimulatorLayer.tsx";
import { SimulatorDockContext, useSimulatorDockState } from "@/components/device/simulatorDock.ts";
import { useThreadPrWatches } from "@/components/git/PrWatchSection.tsx";
import { useGitStatus } from "@/components/git/useGitStatus.ts";
import {
  gitAvailability,
  isSurfaceDisabled,
  type LaunchableSurface,
} from "@/components/preview/sidebarModel.ts";
import { useSidebarShortcuts } from "@/components/preview/useThreadSidebar.ts";
import { previewErrorCount } from "@/components/preview/previewModel.ts";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { cn } from "@/lib/utils.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CrewRailLayout } from "./crew/CrewRailLayout.tsx";
import { PanelToggle, WorkspaceRail } from "./PanelDoors.tsx";
import { buildDoors, type DoorId } from "./panelDoors.ts";
import { ThreadPanelContext } from "./panelContext.ts";
import { findPendingInput } from "./pendingInput.ts";
import { ThreadSidePane, useThreadSidePane } from "./ThreadSidePane.tsx";
import { usePanelLayout } from "./usePanelLayout.ts";

const LIVE_PANEL = "aside:not([inert])";
const COMPOSER = "[data-composer-input]";
const QUESTION = "[data-question-panel]";

const addOnce = (ids: ReadonlyArray<ApprovalId>, id: ApprovalId) =>
  ids.includes(id) ? ids : [...ids, id];

export const THREAD_RIGHT_SIDEBAR_ENABLED = false;

interface ThreadPanelsProps {
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn> | undefined;
  readonly headerMenu?: ReactNode;
  readonly onSendToThread: (prompt: string) => Promise<void>;
  /** The conversation, then the composer area. */
  readonly children: ReactNode;
}

export function ThreadPanels(props: ThreadPanelsProps) {
  if (!THREAD_RIGHT_SIDEBAR_ENABLED) {
    return (
      <CrewRailLayout thread={props.thread} headerMenu={props.headerMenu}>
        {props.children}
      </CrewRailLayout>
    );
  }

  return <ThreadWorkspacePanels {...props} />;
}

export function ThreadWorkspacePanels({
  thread,
  turns,
  headerMenu,
  onSendToThread,
  children,
}: ThreadPanelsProps) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const threadRef = useRef<HTMLElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const layout = usePanelLayout(areaRef, paneRef);
  // A panel the agent opens must not take the keyboard from someone who is typing a message.
  const mayOpen = () => {
    const active = document.activeElement;
    const typing = isEditableElement(active) && threadRef.current?.contains(active) === true;
    return layout !== "cover" || !typing;
  };
  const botName = useWorkspaceSelector(
    (s) => s.agents.find((agent) => agent.primaryThreadId === thread.id)?.name,
  );
  const sidePane = useThreadSidePane(thread.id, mayOpen, {
    name: botName ?? "Agent",
    running: thread.status.kind === "running",
  });
  const scratch = useWorkspaceSelector((s) => isScratchProjectId(s.projects, thread.projectId));
  const gitTarget = { projectId: thread.projectId, threadId: thread.id };
  const tracked = useGitStatus(
    gitTarget,
    turns === undefined
      ? ""
      : `${thread.status.kind === "idle" ? turns.length : "busy"}:${thread.branch}:${thread.runtime}`,
    {
      paused:
        turns === undefined ||
        thread.status.kind === "running" ||
        thread.status.kind === "needs-input",
      skip: scratch,
    },
  );
  const git = scratch
    ? { ...tracked, status: { kind: "not-a-repo" as const, path: thread.cwd } }
    : tracked;
  const { watches } = useThreadPrWatches(thread.id);
  const { sidebar, design, pane } = sidePane;
  const paneOpen = pane.kind !== "closed";
  const covered = paneOpen && layout === "cover";
  const stacked = paneOpen && layout === "stacked";
  const fullscreen = sidePane.fullscreen && layout === "beside";

  const doors = buildDoors({
    git: git.status,
    watches,
    hasDesign: design.files.length > 0,
    scratch,
    pane: pane.kind === "preview" ? { kind: "preview", surface: sidebar.surface } : pane,
    pageErrors: sidebar.activeTab === null ? null : previewErrorCount(sidebar.activeTab),
  });

  const showSurface = (surface: LaunchableSurface) => {
    if (isSurfaceDisabled(surface, gitAvailability(git.status))) return;
    sidebar.show(surface === "browser" && sidebar.tabs.length === 0 ? "new-tab" : surface);
  };
  const simulatorDock = useSimulatorDockState(() => showSurface("simulator"));
  const openDoor = (door: DoorId) =>
    door === "design" ? sidePane.openDesign(null) : showSurface(door);

  const [announced, announce] = useReducer(addOnce, []);
  const { permissionId, questionId } = findPendingInput(turns ?? []);
  const pendingIds = [permissionId, questionId].filter((id) => id !== null);
  const unannounced = covered ? pendingIds.find((id) => !announced.includes(id)) : undefined;
  if (unannounced !== undefined) announce(unannounced);
  const lastAnnounced = announced.at(-1);

  const focusToggle = () => {
    toggleRef.current?.focus();
    if (document.activeElement === toggleRef.current) return;
    threadRef.current?.querySelector<HTMLElement>(COMPOSER)?.focus();
  };
  const closePane = () => {
    const active = document.activeElement;
    const focusInPane = paneRef.current?.contains(active) === true;
    // Committed now, so focus can land in the thread that was inert.
    flushSync(sidePane.close);
    if (focusInPane || (covered && active === document.body)) focusToggle();
  };

  const revealPermissionRef = useRef<(() => void) | null>(null);
  const revealInput = () => {
    flushSync(sidePane.close);
    if (permissionId === null) {
      threadRef.current?.querySelector<HTMLElement>(QUESTION)?.focus();
    } else {
      revealPermissionRef.current?.();
    }
    if (threadRef.current?.contains(document.activeElement) !== true) focusToggle();
  };

  useSidebarShortcuts(paneOpen, showSurface, closePane);

  useLayoutEffect(() => {
    if (!covered) return;
    const panel = paneRef.current?.querySelector<HTMLElement>(LIVE_PANEL);
    if (panel?.contains(document.activeElement) === false) panel.focus({ preventScroll: true });
  }, [covered, pane.kind]);

  const panel = {
    layout,
    covered,
    title: doors.find((door) => door.pressed)?.label ?? "Workspace",
    inputNeeded: pendingIds.length > 0,
    onClose: closePane,
    onRevealInput: revealInput,
    announce,
    revealPermissionRef,
  };

  return (
    <ThreadPanelContext value={panel}>
      <SimulatorDockContext value={simulatorDock}>
        <div ref={areaRef} className="relative flex min-h-0 flex-1 overflow-clip">
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1",
              layout === "beside"
                ? "flex"
                : "grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] [--stacked-panel:max(50%,17.5rem)]",
            )}
          >
            <section
              ref={threadRef}
              data-thread-view=""
              inert={covered}
              data-panel-layout={stacked ? "stacked" : undefined}
              className={cn(
                "relative min-h-0 min-w-0 flex-1 flex-col",
                fullscreen ? "hidden" : "flex",
                layout !== "beside" && "col-start-1 row-start-1",
                stacked && "h-[calc(100%-var(--stacked-panel))] self-end",
              )}
            >
              <CrewRailLayout
                thread={thread}
                headerMenu={
                  <PanelToggle
                    paneOpen={paneOpen}
                    toggleRef={toggleRef}
                    onToggle={paneOpen ? closePane : sidePane.toggle}
                    menu={headerMenu}
                  />
                }
              >
                {children}
              </CrewRailLayout>
              {simulatorDock.floating && <FloatingSimulatorLayer />}
            </section>
            <div ref={paneRef} data-side-pane="" className="contents">
              <span role="status" className="sr-only">
                {lastAnnounced !== undefined && pendingIds.includes(lastAnnounced) && (
                  <span key={lastAnnounced}>Input needed</span>
                )}
              </span>
              <ThreadSidePane
                sidePane={sidePane}
                threadId={thread.id}
                projectId={thread.projectId}
                gitTarget={gitTarget}
                git={git}
                rail={<WorkspaceRail doors={doors} onOpen={openDoor} onClose={closePane} />}
                onShow={showSurface}
                onClose={closePane}
                onSendToThread={onSendToThread}
              />
            </div>
          </div>
        </div>
      </SimulatorDockContext>
    </ThreadPanelContext>
  );
}
