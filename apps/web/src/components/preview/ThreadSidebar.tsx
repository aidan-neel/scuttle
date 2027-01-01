import type { GitTargetRef } from "@scuttle/client-runtime";
import { type ReactNode, useRef, useState } from "react";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { SimulatorSurface } from "@/components/device/SimulatorSurface.tsx";
import { AnimatedRightPane } from "./AnimatedRightPane.tsx";
import { BrowserSurface } from "./BrowserSurface.tsx";
import { GitSurface } from "./GitSurface.tsx";
import { PreviewConsole } from "./PreviewConsole.tsx";
import { PreviewTabStrip } from "./PreviewTabStrip.tsx";
import {
  type LaunchableSurface,
  PREVIEW_SIDEBAR,
  parseStoredSidebarWidth,
} from "./sidebarModel.ts";
import type { ThreadSidebarController } from "./useThreadSidebar.ts";

const WIDTH_STORAGE_KEY = "scuttle.preview-sidebar-width.v2";

const readStoredWidth = () => {
  try {
    return parseStoredSidebarWidth(localStorage.getItem(WIDTH_STORAGE_KEY));
  } catch {
    return PREVIEW_SIDEBAR.initial;
  }
};

const writeStoredWidth = (width: number) => {
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
  } catch {
    return;
  }
};

interface ThreadSidebarProps {
  readonly threadId: string;
  readonly sidebar: ThreadSidebarController;
  readonly gitTarget: GitTargetRef;
  readonly git: GitStatusState;
  readonly rail: ReactNode;
  readonly onShow: (surface: LaunchableSurface) => void;
  readonly onClose: () => void;
}

export function ThreadSidebar({
  threadId,
  sidebar,
  gitTarget,
  git,
  rail,
  onShow,
  onClose,
}: ThreadSidebarProps) {
  const [width, setWidth] = useState(readStoredWidth);
  const latestWidth = useRef(width);
  const [tabError, setTabError] = useState<string | null>(null);
  const { surface, tabs, activeTab } = sidebar;
  const inBrowser = surface === "browser" || surface === "new-tab";

  const resize = (next: number) => {
    latestWidth.current = next;
    setWidth(next);
  };

  return (
    <AnimatedRightPane
      ariaLabel="Workspace"
      width={width}
      onResize={resize}
      onResizeEnd={() => writeStoredWidth(latestWidth.current)}
      onReset={() => {
        resize(PREVIEW_SIDEBAR.initial);
        writeStoredWidth(PREVIEW_SIDEBAR.initial);
      }}
    >
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {inBrowser && tabs.length > 1 && (
            <div className="flex h-10 shrink-0 items-center border-b border-line px-2">
              <PreviewTabStrip
                tabs={tabs}
                activeId={surface === "new-tab" ? null : (activeTab?.id ?? null)}
                onSelect={sidebar.selectTab}
                onCloseError={setTabError}
                onNewTab={() => sidebar.show("new-tab")}
              />
            </div>
          )}
          {tabError !== null && (
            <p role="alert" className="px-3 pb-1.5 text-meta text-danger">
              {tabError}
            </p>
          )}
          <div
            key={surface}
            className="flex min-h-0 flex-1 flex-col transition-opacity duration-110 ease-out starting:opacity-0"
          >
            <SidebarSurfaceView
              threadId={threadId}
              sidebar={sidebar}
              gitTarget={gitTarget}
              git={git}
              onShow={onShow}
              onClose={onClose}
            />
          </div>
        </div>
        {rail}
      </div>
    </AnimatedRightPane>
  );
}

export function SidebarSurfaceView({
  threadId,
  sidebar,
  gitTarget,
  git,
  onShow,
  onClose,
}: Omit<ThreadSidebarProps, "rail">) {
  const { surface, activeTab } = sidebar;
  if (surface === "simulator") return <SimulatorSurface />;
  if (surface === "changes" || surface === "requests") {
    return <GitSurface kind={surface} target={gitTarget} git={git} />;
  }
  if (surface === "console") {
    return activeTab === null ? (
      <p className="m-auto px-6 text-center text-label text-fg-muted">
        Open a page in the browser to see its console.
      </p>
    ) : (
      <PreviewConsole tab={activeTab} />
    );
  }
  return (
    <BrowserSurface
      threadId={threadId}
      tab={surface === "new-tab" ? null : activeTab}
      control={{
        driver: sidebar.driver,
        activity: sidebar.activity,
        takeOver: sidebar.takeOver,
        handBack: sidebar.handBack,
        recordAction: sidebar.recordAction,
        showConsole: () => onShow("console"),
      }}
      onClose={onClose}
    />
  );
}
