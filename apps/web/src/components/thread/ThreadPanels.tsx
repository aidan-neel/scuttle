import type { Thread } from "@scuttle/contracts";
import { type ReactNode, useRef } from "react";
import { useThreadPrWatches } from "@/components/git/PrWatchSection.tsx";
import { useGitStatus } from "@/components/git/useGitStatus.ts";
import {
  gitAvailability,
  isSurfaceDisabled,
  type LaunchableSurface,
} from "@/components/preview/sidebarModel.ts";
import { useSidebarShortcuts } from "@/components/preview/useThreadSidebar.ts";
import { WorkspaceHeaderActions } from "@/components/shell/WorkspaceHeaderContext.tsx";
import { cn } from "@/lib/utils.ts";
import { PanelDoors } from "./PanelDoors.tsx";
import { buildDoors, type DoorId } from "./panelDoors.ts";
import { ThreadSidePane, useThreadSidePane } from "./ThreadSidePane.tsx";

interface ThreadPanelsProps {
  readonly thread: Thread;
  readonly turnCount: number;
  readonly headerMenu?: ReactNode;
  readonly onSendToThread: (prompt: string) => Promise<void>;
  /** The conversation, then the composer area: a narrow layout puts the open panel over the first only. */
  readonly children: ReactNode;
}

export function ThreadPanels({
  thread,
  turnCount,
  headerMenu,
  onSendToThread,
  children,
}: ThreadPanelsProps) {
  const sidePane = useThreadSidePane(thread.id);
  const gitTarget = { projectId: thread.projectId, threadId: thread.id };
  const git = useGitStatus(
    gitTarget,
    `${thread.status.kind === "idle" ? turnCount : "busy"}:${thread.branch}:${thread.runtime}`,
    { paused: thread.status.kind === "running" || thread.status.kind === "needs-input" },
  );
  const { watches } = useThreadPrWatches(thread.id);
  const { sidebar, design, pane, fullscreen } = sidePane;
  const paneOpen = pane.kind !== "closed";

  const doors = buildDoors({
    git: git.status,
    watches,
    hasDesign: design.files.length > 0,
    pane: pane.kind === "preview" ? { kind: "preview", surface: sidebar.surface } : pane,
  });

  const showSurface = (surface: LaunchableSurface) => {
    if (isSurfaceDisabled(surface, gitAvailability(git.status))) return;
    sidebar.show(surface === "browser" && sidebar.tabs.length === 0 ? "new-tab" : surface);
  };
  const openDoor = (door: DoorId) =>
    door === "design" ? sidePane.openDesign(null) : showSurface(door);

  const paneRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const closePane = () => {
    const focusInPane = paneRef.current?.contains(document.activeElement) === true;
    sidePane.close();
    if (focusInPane) toggleRef.current?.focus();
  };

  useSidebarShortcuts(paneOpen, showSurface, closePane);

  return (
    <div className="@container/thread relative flex min-h-0 flex-1 overflow-hidden">
      <WorkspaceHeaderActions>
        <PanelDoors
          doors={doors}
          paneOpen={paneOpen}
          toggleRef={toggleRef}
          onOpen={openDoor}
          onToggle={sidePane.toggle}
          menu={headerMenu}
        />
      </WorkspaceHeaderActions>
      <div className="flex min-h-0 min-w-0 flex-1 @max-[45rem]/thread:grid @max-[45rem]/thread:grid-cols-[minmax(0,1fr)] @max-[45rem]/thread:grid-rows-[minmax(0,1fr)_auto]">
        <section
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col @max-[45rem]/thread:contents [&>:first-child]:row-start-1 [&>:nth-child(2)]:row-start-2 [&>*]:col-start-1",
            fullscreen ? "hidden" : "flex",
          )}
        >
          {children}
        </section>
        <div ref={paneRef} data-side-pane="" className="contents">
          <ThreadSidePane
            sidePane={sidePane}
            threadId={thread.id}
            projectId={thread.projectId}
            gitTarget={gitTarget}
            git={git}
            onShow={showSurface}
            onClose={closePane}
            onSendToThread={onSendToThread}
          />
        </div>
      </div>
    </div>
  );
}
