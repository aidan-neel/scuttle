import type { GitTargetRef } from "@scuttle/client-runtime";
import { useRef, useState } from "react";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { AnimatedRightPane } from "./AnimatedRightPane.tsx";
import { BrowserSurface } from "./BrowserSurface.tsx";
import { GitSurface } from "./GitSurface.tsx";
import { PreviewTabStrip } from "./PreviewTabStrip.tsx";
import { SurfaceLauncher } from "./SurfaceLauncher.tsx";
import {
  gitAvailability,
  type LaunchableSurface,
  PREVIEW_SIDEBAR,
  parseStoredSidebarWidth,
} from "./sidebarModel.ts";
import { surfaceList } from "./surfaces.ts";
import type { ThreadSidebarController } from "./useThreadSidebar.ts";

const WIDTH_STORAGE_KEY = "scuttle.preview-sidebar-width.v1";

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
  readonly onShow: (surface: LaunchableSurface) => void;
  readonly onClose: () => void;
}

export function ThreadSidebar({
  threadId,
  sidebar,
  gitTarget,
  git,
  onShow,
  onClose,
}: ThreadSidebarProps) {
  const [width, setWidth] = useState(readStoredWidth);
  const latestWidth = useRef(width);
  const [tabError, setTabError] = useState<string | null>(null);
  const surfaces = surfaceList(git.status?.kind === "repo" ? git.status.forge : null);
  const { surface, tabs, activeTab } = sidebar;
  const inBrowser = surface === "browser" || surface === "new-tab";

  const resize = (next: number) => {
    latestWidth.current = next;
    setWidth(next);
  };

  return (
    <AnimatedRightPane
      ariaLabel="Side panel"
      width={width}
      onResize={resize}
      onResizeEnd={() => writeStoredWidth(latestWidth.current)}
      onReset={() => {
        resize(PREVIEW_SIDEBAR.initial);
        writeStoredWidth(PREVIEW_SIDEBAR.initial);
      }}
    >
      {inBrowser && tabs.length > 0 && (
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
        {surface === "launcher" ? (
          <SurfaceLauncher
            threadId={threadId}
            surfaces={surfaces}
            git={gitAvailability(git.status)}
            onShow={onShow}
          />
        ) : surface === "changes" || surface === "requests" ? (
          <GitSurface kind={surface} target={gitTarget} git={git} />
        ) : (
          <BrowserSurface
            threadId={threadId}
            tab={surface === "new-tab" ? null : activeTab}
            onClose={onClose}
          />
        )}
      </div>
    </AnimatedRightPane>
  );
}
