import type { GitTargetRef } from "@scuttle/client-runtime";
import type { DesignFileId } from "@scuttle/shared/ids";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useState } from "react";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { useDesignPaneRequest } from "@/components/design/designPaneRequest.ts";
import { useThreadDesign } from "@/components/design/useThreadDesign.ts";
import { AnimatedRightPane } from "@/components/preview/AnimatedRightPane.tsx";
import {
  clampSidebarWidth,
  type LaunchableSurface,
  PREVIEW_SIDEBAR,
} from "@/components/preview/sidebarModel.ts";
import { ThreadSidebar } from "@/components/preview/ThreadSidebar.tsx";
import { type SidebarAgent, useThreadSidebar } from "@/components/preview/useThreadSidebar.ts";
import { DeferredThreadDesignPanel } from "./DeferredPanels.tsx";
import { paneToReopen } from "./panelDoors.ts";

type SidePane =
  | { readonly kind: "closed" }
  | { readonly kind: "preview" }
  | { readonly kind: "design"; readonly fileId: DesignFileId | null };

interface SidePaneState {
  readonly threadId: string;
  readonly pane: SidePane;
  readonly lastOpened: "preview" | "design";
  readonly previewSeen: boolean;
  readonly fullscreen: boolean;
  readonly designWidth: number;
}

const CLOSED: SidePane = { kind: "closed" };

const initialDesignWidth = () =>
  typeof window === "undefined"
    ? PREVIEW_SIDEBAR.initial
    : clampSidebarWidth(window.innerWidth * 0.5);

const initialState = (threadId: string, designWidth: number): SidePaneState => ({
  threadId,
  pane: CLOSED,
  lastOpened: "preview",
  previewSeen: false,
  fullscreen: false,
  designWidth,
});

export function useThreadSidePane(threadId: string, mayOpen: () => boolean, agent: SidebarAgent) {
  const sidebar = useThreadSidebar(threadId, mayOpen, agent);
  const [state, setState] = useState(() => initialState(threadId, initialDesignWidth()));
  let current = state.threadId === threadId ? state : initialState(threadId, state.designWidth);
  if (sidebar.open !== current.previewSeen) {
    const pane: SidePane = sidebar.open
      ? { kind: "preview" }
      : current.pane.kind === "preview"
        ? CLOSED
        : current.pane;
    current = {
      ...current,
      previewSeen: sidebar.open,
      pane,
      lastOpened: sidebar.open ? "preview" : current.lastOpened,
    };
  }
  if (current !== state) setState(current);

  const openDesign = (fileId: DesignFileId | null) => {
    sidebar.setOpen(false);
    setState((s) => ({ ...s, pane: { kind: "design", fileId }, lastOpened: "design" }));
  };

  const design = useThreadDesign({
    threadId,
    preferredFileId: current.pane.kind === "design" ? current.pane.fileId : null,
    active: current.pane.kind === "design",
    onNewFile: (file) => {
      if (mayOpen()) openDesign(file.id);
    },
  });

  useDesignPaneRequest(threadId, () => openDesign(null));

  const close = () => {
    sidebar.setOpen(false);
    setState((s) => ({ ...s, pane: CLOSED, fullscreen: false }));
  };

  const toggle = () => {
    if (current.pane.kind !== "closed") close();
    else if (paneToReopen(current.lastOpened, design.files.length > 0) === "design")
      openDesign(null);
    else sidebar.setOpen(true);
  };

  return {
    pane: current.pane,
    sidebar,
    design,
    fullscreen: current.fullscreen && current.pane.kind === "design",
    designWidth: current.designWidth,
    openDesign,
    close,
    toggle,
    setFullscreen: (fullscreen: boolean) => setState((s) => ({ ...s, fullscreen })),
    setDesignWidth: (designWidth: number) => setState((s) => ({ ...s, designWidth })),
  };
}

type ThreadSidePaneController = ReturnType<typeof useThreadSidePane>;

interface ThreadSidePaneProps {
  readonly sidePane: ThreadSidePaneController;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly gitTarget: GitTargetRef;
  readonly git: GitStatusState;
  readonly rail: ReactNode;
  readonly onShow: (surface: LaunchableSurface) => void;
  readonly onClose: () => void;
  readonly onSendToThread: (message: string) => Promise<void>;
}

export function ThreadSidePane({
  sidePane,
  threadId,
  projectId,
  gitTarget,
  git,
  rail,
  onShow,
  onClose,
  onSendToThread,
}: ThreadSidePaneProps) {
  const { pane, fullscreen } = sidePane;

  return (
    <AnimatePresence key={threadId} initial={false}>
      {pane.kind === "preview" && (
        <ThreadSidebar
          key="preview"
          threadId={threadId}
          sidebar={sidePane.sidebar}
          gitTarget={gitTarget}
          git={git}
          rail={rail}
          onShow={onShow}
          onClose={onClose}
        />
      )}
      {pane.kind === "design" && (
        <AnimatedRightPane
          key="design"
          ariaLabel="Design canvas"
          width={sidePane.designWidth}
          fullscreen={fullscreen}
          onResize={sidePane.setDesignWidth}
          onResizeEnd={() => undefined}
          onReset={() => sidePane.setDesignWidth(initialDesignWidth())}
        >
          <div className="flex min-h-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <DeferredThreadDesignPanel
                design={sidePane.design}
                threadId={threadId}
                projectId={projectId}
                fullscreen={fullscreen}
                onToggleFullscreen={() => sidePane.setFullscreen(!fullscreen)}
                onSelectFile={sidePane.openDesign}
                onSendToThread={onSendToThread}
              />
            </div>
            {!fullscreen && rail}
          </div>
        </AnimatedRightPane>
      )}
    </AnimatePresence>
  );
}
