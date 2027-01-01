import type { PrWatch } from "@scuttle/contracts";
import { useEffect, useRef } from "react";
import { usePrWatches } from "@/components/pulls/usePullRequests.ts";
import { AgentList } from "@/components/shell/AgentList.tsx";
import { useOpenCreateAgent } from "@/components/shell/openCreateAgent.ts";
import { SidebarFooter } from "@/components/shell/SidebarFooter.tsx";
import { SkillsOptInPrompt } from "@/components/shell/SkillsOptInCard.tsx";
import { useLiveThreads } from "@/components/shell/useLiveThreads.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { observeThreads } from "@/lib/threadSeen.ts";
import { useUnifiedThreads } from "@/lib/useFleetThreads.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { PrChipState } from "../primitives/index.ts";
import { CaptainsSidebar } from "../sidebar/index.ts";
import { useOpenCaptainSettings } from "./openCaptainSettings.ts";
import { useThreadRowDialogs } from "./useThreadRowDialogs.tsx";

const PR_RANK: Record<PrChipState, number> = { closed: 0, merged: 1, draft: 2, open: 3 };

/** The state each thread's row shows. An open pull request wins over a finished one. */
export const prStatesOf = (watches: ReadonlyArray<PrWatch>): Record<string, PrChipState> => {
  const states: Record<string, PrChipState> = {};
  for (const { threadId, lastSnapshot } of watches) {
    if (lastSnapshot === undefined) continue;
    const next: PrChipState =
      lastSnapshot.state === "open" && lastSnapshot.isDraft ? "draft" : lastSnapshot.state;
    const current = states[threadId];
    if (current === undefined || PR_RANK[next] > PR_RANK[current]) states[threadId] = next;
  }
  return states;
};

/** Loads delegation links and keeps read marks current, for every thread the app knows. */
function useThreadBookkeeping() {
  const actions = useWorkspaceActions();
  const { loadDelegationLinks, organizeThread } = actions;
  const syncEpoch = useWorkspaceSelector((state) => state.syncEpoch);
  const activeThreadId = useWorkspaceSelector((state) => state.activeThreadId);
  const local = useWorkspaceSelector((state) => state.threads);
  const { cloud } = useFleet();
  const { rows } = useUnifiedThreads();
  const liveThreads = useLiveThreads(local, rows);
  const markedRead = useRef<string | null>(null);

  useEffect(() => {
    void loadDelegationLinks().catch(() => undefined);
  }, [syncEpoch, loadDelegationLinks]);

  useEffect(() => {
    observeThreads(liveThreads, activeThreadId);
  }, [liveThreads, activeThreadId]);

  useEffect(() => {
    if (activeThreadId === null || markedRead.current === activeThreadId) return;
    const active = rows.find(({ thread }) => thread.id === activeThreadId);
    if (active === undefined) return;
    markedRead.current = activeThreadId;
    if (active.kind === "cloud") {
      if (active.thread.unreadAt === null) return;
      void cloud?.updateCloudThread(active.thread.id, { unreadAt: null }).catch(() => undefined);
      return;
    }
    if (active.thread.unreadAt === undefined) return;
    const organize =
      active.location === "remote" ? active.controller.actions.organizeThread : organizeThread;
    void organize(active.thread.id, { action: "mark_read" }).catch(() => undefined);
  }, [activeThreadId, cloud, organizeThread, rows]);
}

export function LiveSidebar({
  showLogo,
  onSearch,
  onNewThread,
  onCollapse,
  onPrefetchSettings,
}: {
  readonly showLogo: boolean;
  readonly onSearch: () => void;
  readonly onNewThread: () => void;
  readonly onCollapse: () => void;
  readonly onPrefetchSettings: () => void;
}) {
  const createCaptain = useOpenCreateAgent();
  const openSettings = useOpenCaptainSettings();
  const prStates = prStatesOf(usePrWatches());
  const { extras, dialogs } = useThreadRowDialogs();
  useThreadBookkeeping();

  return (
    <CaptainsSidebar
      className="w-full"
      showLogo={showLogo}
      prStates={prStates}
      onSearch={onSearch}
      onNewThread={onNewThread}
      onCollapse={onCollapse}
      onNewCaptain={createCaptain}
      renderAgents={(view) => (
        <AgentList filterProjectId={null} onCreateAgent={createCaptain} captains={view} />
      )}
      onOpenCaptainSettings={openSettings}
      rowExtras={extras}
      footer={
        <>
          <SkillsOptInPrompt />
          <SidebarFooter isSettings={false} onPrefetchSettings={onPrefetchSettings} />
          {dialogs}
        </>
      }
    />
  );
}
