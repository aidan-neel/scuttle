import { File as FileIcon } from "@mynaui/icons-react";
import type { GitTargetRef } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import type { DesignFileId } from "@scuttle/shared/ids";
import { useState } from "react";
import { useThreadDesign } from "@/components/design/useThreadDesign.ts";
import type { GitStatusState } from "@/components/git/useGitStatus.ts";
import { PreviewTabStrip } from "@/components/preview/PreviewTabStrip.tsx";
import { SidebarSurfaceView } from "@/components/preview/ThreadSidebar.tsx";
import { useThreadSidebar } from "@/components/preview/useThreadSidebar.ts";
import { ProviderLimitsList } from "@/components/settings/limits/ProviderLimits.tsx";
import { CheckoutFileBody } from "@/components/thread/CheckoutFileViewer.tsx";
import { DeferredThreadDesignPanel } from "@/components/thread/DeferredPanels.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useUsageLimits } from "@/lib/usageLimits.ts";
import type { CaptainTabOf } from "../workspace/index.ts";
import { PaneEmpty, PaneLoading } from "../workspace/PaneNotice.tsx";
import { PaneBack, PaneList, PaneListRow } from "./PaneList.tsx";

const alwaysOpen = () => true;

export function PreviewSlot({
  thread,
  url,
  git,
  gitTarget,
  onClose,
}: {
  readonly thread: Thread;
  readonly url: string | null;
  readonly git: GitStatusState;
  readonly gitTarget: GitTargetRef;
  readonly onClose: () => void;
}) {
  const sidebar = useThreadSidebar(thread.id, alwaysOpen, {
    name: thread.captain?.name ?? "Agent",
    running: thread.status.kind === "running",
  });
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);
  const wanted = sidebar.tabs.find((tab) => tab.url === url);
  if (wanted !== undefined && shownUrl !== url) {
    setShownUrl(url);
    sidebar.selectTab(wanted.id);
  }

  const { tabs, activeTab } = sidebar;
  const inConsole = sidebar.surface === "console" && activeTab !== null;
  const fresh = activeTab === null || sidebar.surface === "new-tab";
  const surface = inConsole ? "console" : fresh ? "new-tab" : "browser";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(tabs.length > 1 || inConsole || (fresh && tabs.length > 0)) && (
        <div className="flex h-10 shrink-0 items-center px-2">
          <PreviewTabStrip
            tabs={tabs}
            activeId={surface === "browser" ? (activeTab?.id ?? null) : null}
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
      <SidebarSurfaceView
        threadId={thread.id}
        sidebar={{ ...sidebar, surface }}
        gitTarget={gitTarget}
        git={git}
        onShow={sidebar.show}
        onClose={onClose}
      />
    </div>
  );
}

export function DesignSlot({
  thread,
  expanded,
  onToggleExpanded,
  onSendToThread,
}: {
  readonly thread: Thread;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onSendToThread: (prompt: string) => Promise<void>;
}) {
  const [fileId, setFileId] = useState<DesignFileId | null>(null);
  const design = useThreadDesign({
    threadId: thread.id,
    preferredFileId: fileId,
    active: true,
    onNewFile: (file) => setFileId(file.id),
  });
  return (
    <DeferredThreadDesignPanel
      design={design}
      threadId={thread.id}
      projectId={thread.projectId}
      fullscreen={expanded}
      onToggleFullscreen={onToggleExpanded}
      onSelectFile={setFileId}
      onSendToThread={onSendToThread}
    />
  );
}

/** The files this thread changed, and a read-only view of the open one. */
export function FilesSlot({
  threadId,
  path,
  git,
  onOpen,
}: {
  readonly threadId: string;
  readonly path: string | null;
  readonly git: GitStatusState;
  readonly onOpen: (tab: CaptainTabOf<"files">) => void;
}) {
  if (path !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PaneBack
          label="All files"
          title={path}
          onBack={() => onOpen({ kind: "files", path: null })}
        />
        <CheckoutFileBody threadId={threadId} target={{ path, line: null }} />
      </div>
    );
  }
  const { status } = git;
  if (status === null) {
    return git.error === null ? (
      <PaneLoading className="flex-1" />
    ) : (
      <PaneEmpty label={git.error} className="flex-1" />
    );
  }
  const files =
    status.kind === "repo" ? status.files.filter((file) => file.status !== "deleted") : [];
  if (files.length === 0) return <PaneEmpty label="No changed files" className="flex-1" />;

  return (
    <PaneList label="Changed files">
      {files.map((file) => (
        <PaneListRow
          key={file.path}
          name={file.path}
          glyph={<Icon icon={FileIcon} className="size-4" />}
          trailing={
            <span className="flex shrink-0 gap-2 text-meta tabular-nums">
              {file.additions > 0 && (
                <span className="text-(--diff-add-fg)">+{file.additions}</span>
              )}
              {file.deletions > 0 && (
                <span className="text-(--diff-remove-fg)">−{file.deletions}</span>
              )}
            </span>
          }
          onOpen={() => onOpen({ kind: "files", path: file.path })}
        />
      ))}
    </PaneList>
  );
}

export function LimitsSlot() {
  const nowMs = useMinuteNow();
  const usage = useUsageLimits();
  if (usage.kind === "loading") return <PaneLoading className="flex-1" />;
  if (usage.kind === "error") return <PaneEmpty label={usage.message} className="flex-1" />;
  if (usage.report.providers.length === 0)
    return <PaneEmpty label="No limits" className="flex-1" />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pt-1.5 pb-4">
      <ProviderLimitsList providers={usage.report.providers} nowMs={nowMs} />
    </div>
  );
}
