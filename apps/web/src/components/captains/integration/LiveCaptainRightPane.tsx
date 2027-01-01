import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { useRef, useState } from "react";
import { useTask } from "@/components/agents/useTask.ts";
import { useGitStatus } from "@/components/git/useGitStatus.ts";
import { AnimatedRightPane } from "@/components/preview/AnimatedRightPane.tsx";
import { PREVIEW_SIDEBAR, parseStoredSidebarWidth } from "@/components/preview/sidebarModel.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { isScratchProjectId } from "@/lib/scratchProjects.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useCaptainMutation } from "../api.ts";
import { useSubagentRuns } from "../workApi.ts";
import { CaptainRightPane, type CaptainTabSlots, type HubService } from "../workspace/index.ts";
import { activeTab } from "../workspace/tabModel.ts";
import type { CaptainWorkbench } from "./captainWorkbench.tsx";
import { DesignSlot, FilesSlot, LimitsSlot, PreviewSlot } from "./PaneSlots.tsx";
import { DiffSlot, PullRequestSlot } from "./ReviewSlots.tsx";
import { useHubData } from "./useHubData.ts";
import { useSideChat } from "./useSideChat.ts";
import { GoalsSlot, NeedsYouSlot, PagesSlot, ServicesSlot } from "./WorkSlots.tsx";

const WIDTH_KEY = "scuttle.captain-pane-width";

const readWidth = () => {
  try {
    return parseStoredSidebarWidth(localStorage.getItem(WIDTH_KEY));
  } catch {
    return PREVIEW_SIDEBAR.initial;
  }
};

const writeWidth = (width: number) => {
  try {
    localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    return;
  }
};

interface LiveCaptainRightPaneProps {
  readonly workbench: CaptainWorkbench;
  readonly turns: ReadonlyArray<ThreadTurn> | undefined;
  readonly onSendToThread: (prompt: string) => Promise<void>;
  readonly onClose: () => void;
}

function useThreadGit(thread: Thread, turns: ReadonlyArray<ThreadTurn> | undefined) {
  const scratch = useWorkspaceSelector((s) => isScratchProjectId(s.projects, thread.projectId));
  const busy = isThreadBusy(thread.status);
  const gitTarget = { projectId: thread.projectId, threadId: thread.id };
  const tracked = useGitStatus(
    gitTarget,
    turns === undefined ? "" : `${busy ? "busy" : turns.length}:${thread.branch}:${thread.runtime}`,
    { paused: turns === undefined || busy, skip: scratch },
  );
  const git = scratch
    ? { ...tracked, status: { kind: "not-a-repo" as const, path: thread.cwd } }
    : tracked;
  return { git, gitTarget };
}

function useKeepAwake(thread: Thread) {
  const mutate = useCaptainMutation();
  const { refreshWorkspace } = useWorkspaceActions();
  const task = useTask();
  return {
    on: thread.keepAwake ?? false,
    error: task.error,
    set: (on: boolean) =>
      void task.run(async () => {
        await mutate((api) => api.setKeepAwake(thread.id, on));
        await refreshWorkspace().catch(() => undefined);
      }, "Couldn't change Keep awake."),
  };
}

function PaneBody({ workbench, turns, onSendToThread, onClose }: LiveCaptainRightPaneProps) {
  const { thread, tabs } = workbench;
  const { state, dispatch } = tabs;
  const target = useWorkspaceTarget();
  const { git, gitTarget } = useThreadGit(thread, turns);
  const hub = useHubData(thread, git);
  const runs = useSubagentRuns(thread.id);
  const threads = useWorkspaceSelector((s) => s.threads);
  const keepAwake = useKeepAwake(thread);
  const chat = { thread, onSendToThread };
  const topTab = activeTab(state.top);
  const bottomTab = state.bottom === null ? null : activeTab(state.bottom);
  const topChat = useSideChat({ ...chat, pane: "top", tab: topTab });
  const bottomChat = useSideChat({ ...chat, pane: "bottom", tab: bottomTab });
  const review = { thread, git, gitTarget, onSendToThread };
  const { openTab } = workbench;

  const openService = async ({ id, port }: HubService) => {
    try {
      const api = await getPlatformApi(target);
      const page = await api.openPreviewTab({ port, threadId: thread.id, reuseExisting: true });
      openTab({ kind: "preview", url: page.url });
    } catch {
      openTab({ kind: "services", serviceId: id });
    }
  };

  const slots: CaptainTabSlots = {
    "needs-you": (tab) => (
      <NeedsYouSlot key={tab.requestId} thread={thread} requestId={tab.requestId} />
    ),
    preview: (tab) => (
      <PreviewSlot
        thread={thread}
        url={tab.url}
        git={git}
        gitTarget={gitTarget}
        onClose={onClose}
      />
    ),
    design: () => (
      <DesignSlot
        thread={thread}
        expanded={state.expanded !== null}
        onToggleExpanded={() =>
          dispatch({
            type: "toggle-expanded",
            pane: bottomTab?.kind === "design" ? "bottom" : "top",
          })
        }
        onSendToThread={onSendToThread}
      />
    ),
    files: (tab) => <FilesSlot threadId={thread.id} path={tab.path} git={git} onOpen={openTab} />,
    diff: () => <DiffSlot {...review} />,
    pr: (tab) => <PullRequestSlot {...review} number={tab.number} />,
    goals: (tab) => <GoalsSlot thread={thread} goalId={tab.goalId} onOpen={openTab} />,
    limits: () => <LimitsSlot />,
    pages: (tab) => <PagesSlot thread={thread} pageId={tab.pageId} onOpen={openTab} />,
    services: () => <ServicesSlot thread={thread} keepAwake={keepAwake} onOpen={openTab} />,
  };

  return (
    <CaptainRightPane
      tabs={tabs}
      hub={{
        hub,
        keepAwake: keepAwake.on,
        onKeepAwakeChange: keepAwake.set,
        onOpenService: (service) => void openService(service),
      }}
      subagents={{
        subagents:
          runs.kind === "ready"
            ? {
                kind: "ready",
                value: runs.value.map((run) => ({
                  run,
                  provider:
                    threads.find(({ id }) => id === run.childThreadId)?.modelSelection
                      .providerKind ?? null,
                })),
              }
            : runs,
        onSelect: (run) =>
          dispatch({
            type: "open-below",
            tab: { kind: "side-chat", chatId: run.childThreadId },
          }),
      }}
      sideChat={(tab) => {
        const shown = tab === bottomTab ? bottomChat : topChat;
        if (shown === null) throw new Error("This tab is not a side chat.");
        return shown;
      }}
      slots={slots}
      onTogglePanel={onClose}
      className="flex-1"
    />
  );
}

/** The thread's right pane with every tab on live data. Nothing loads until it opens. */
export function LiveCaptainRightPane(props: LiveCaptainRightPaneProps) {
  const [width, setWidth] = useState(readWidth);
  const latestWidth = useRef(width);
  const resize = (next: number) => {
    latestWidth.current = next;
    setWidth(next);
  };

  return (
    <AnimatedRightPane
      ariaLabel="Panel"
      width={width}
      onResize={resize}
      onResizeEnd={() => writeWidth(latestWidth.current)}
      onReset={() => {
        resize(PREVIEW_SIDEBAR.initial);
        writeWidth(PREVIEW_SIDEBAR.initial);
      }}
    >
      <PaneBody key={props.workbench.thread.id} {...props} />
    </AnimatedRightPane>
  );
}
