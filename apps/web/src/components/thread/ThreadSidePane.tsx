import { PanelRight as PanelRightIcon } from "@mynaui/icons-react";
import type { GitTargetRef } from "@scuttle/client-runtime";
import type { DesignFileId } from "@scuttle/shared/ids";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { ThreadDesignPanel } from "@/components/design/ThreadDesignPanel.tsx";
import { useThreadDesign } from "@/components/design/useThreadDesign.ts";
import { AnimatedRightPane } from "@/components/preview/AnimatedRightPane.tsx";
import { clampSidebarWidth, PREVIEW_SIDEBAR } from "@/components/preview/sidebarModel.ts";
import { ThreadSidebar } from "@/components/preview/ThreadSidebar.tsx";
import { useThreadSidebar } from "@/components/preview/useThreadSidebar.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

export type SidePane =
  | { readonly kind: "closed" }
  | { readonly kind: "preview" }
  | { readonly kind: "design"; readonly fileId: DesignFileId | null };

interface SidePaneState {
  readonly threadId: string;
  readonly pane: SidePane;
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
  previewSeen: false,
  fullscreen: false,
  designWidth,
});

export function useThreadSidePane(threadId: string) {
  const sidebar = useThreadSidebar(threadId);
  const [state, setState] = useState(() => initialState(threadId, initialDesignWidth()));
  let current = state.threadId === threadId ? state : initialState(threadId, state.designWidth);
  if (sidebar.open !== current.previewSeen) {
    const pane: SidePane = sidebar.open
      ? { kind: "preview" }
      : current.pane.kind === "preview"
        ? CLOSED
        : current.pane;
    current = { ...current, previewSeen: sidebar.open, pane };
  }
  if (current !== state) setState(current);

  const openDesign = (fileId: DesignFileId | null) => {
    sidebar.setOpen(false);
    setState((s) => ({ ...s, pane: { kind: "design", fileId } }));
  };

  const design = useThreadDesign({
    threadId,
    preferredFileId: current.pane.kind === "design" ? current.pane.fileId : null,
    active: current.pane.kind === "design",
    onNewFile: (file) => openDesign(file.id),
  });

  const close = () => {
    sidebar.setOpen(false);
    setState((s) => ({ ...s, pane: CLOSED, fullscreen: false }));
  };

  return {
    pane: current.pane,
    sidebar,
    design,
    fullscreen: current.fullscreen && current.pane.kind === "design",
    designWidth: current.designWidth,
    openDesign,
    close,
    togglePreview: () => (current.pane.kind !== "closed" ? close() : sidebar.setOpen(true)),
    setFullscreen: (fullscreen: boolean) => setState((s) => ({ ...s, fullscreen })),
    setDesignWidth: (designWidth: number) => setState((s) => ({ ...s, designWidth })),
  };
}

export type ThreadSidePaneController = ReturnType<typeof useThreadSidePane>;

export function SidePaneHeaderButtons({
  sidePane,
}: {
  readonly sidePane: ThreadSidePaneController;
}) {
  const isOpen = sidePane.pane.kind !== "closed";
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={isOpen}
      aria-label={isOpen ? "Hide side panel" : "Show side panel"}
      onClick={sidePane.togglePreview}
      className="aria-pressed:bg-(--wash) aria-pressed:text-fg"
    >
      <Icon icon={PanelRightIcon} />
    </Button>
  );
}

interface ThreadSidePaneProps {
  readonly sidePane: ThreadSidePaneController;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly gitTarget: GitTargetRef;
  readonly gitRefreshKey: string;
  readonly gitPaused: boolean;
  readonly onSendToThread: (message: string) => Promise<void>;
}

export function ThreadSidePane({
  sidePane,
  threadId,
  projectId,
  gitTarget,
  gitRefreshKey,
  gitPaused,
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
          gitRefreshKey={gitRefreshKey}
          gitPaused={gitPaused}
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
          <ThreadDesignPanel
            design={sidePane.design}
            threadId={threadId}
            projectId={projectId}
            fullscreen={fullscreen}
            onToggleFullscreen={() => sidePane.setFullscreen(!fullscreen)}
            onClose={sidePane.close}
            onSelectFile={sidePane.openDesign}
            onSendToThread={onSendToThread}
          />
        </AnimatedRightPane>
      )}
    </AnimatePresence>
  );
}
