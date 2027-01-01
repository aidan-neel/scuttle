import { threadLocation } from "@/lib/workspaceScope.ts";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import {
  CaptainHeaderControls,
  CaptainTitle,
} from "@/components/captains/integration/CaptainThreadHeader.tsx";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { isNewThreadArrival } from "@/components/thread/composerHandoff.ts";
import { useCrewDelegation } from "@/components/thread/CrewBriefCard.tsx";
import { usePendingThread } from "@/components/thread/pendingThread.ts";
import { ThreadHeaderMenu } from "@/components/thread/ThreadHeaderMenu.tsx";
import { ThreadPanels } from "@/components/thread/ThreadPanels.tsx";
import { ThreadView } from "@/components/thread/ThreadView.tsx";
import type { TurnSearch } from "@/components/thread/turnSearch.ts";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { ConversationPageSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { formatModelSlug } from "@/lib/modelName.ts";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export function ThreadPage({ threadId, search }: { threadId: string; search: TurnSearch }) {
  const navigate = useNavigate();
  const pending = usePendingThread(threadId);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const loadedDetail = useThreadDetail(threadId);
  const detail = pending?.detail ?? loadedDetail;
  const threadSummary = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const removed = useWorkspaceSelector((s) => s.deletedThreadIds.has(threadId));
  const { loadThreadDetail, setActiveThread, sendTurn } = useWorkspaceActions();
  const [loadError, setLoadError] = useState<string | null>(null);
  const owningAgentId = useWorkspaceSelector(
    (s) => s.agents.find((agent) => agent.primaryThreadId === threadId)?.id,
  );

  useEffect(() => {
    if (pending !== null) return;
    setActiveThread(threadId);
    return () => {
      setActiveThread(null);
    };
  }, [threadId, pending, setActiveThread]);

  useEffect(() => {
    if (pending !== null) return;
    let active = true;
    setLoadError(null);
    void loadThreadDetail(threadId).catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : "Failed to load thread.");
    });
    return () => {
      active = false;
    };
  }, [threadId, syncEpoch, pending, loadThreadDetail]);

  const crew = useCrewDelegation(threadId);

  if (owningAgentId !== undefined) {
    return (
      <Navigate to="/bots/$agentId" params={{ agentId: owningAgentId }} search={search} replace />
    );
  }

  const unavailable = removed ? "This thread was removed." : (pending?.error ?? loadError);
  if (unavailable !== null) return <UnavailablePage message={unavailable} />;

  const thread = detail?.thread ?? threadSummary;
  const arriving = isNewThreadArrival(threadId);
  // Skullet re-measures everything inside a loaded <Skeleton> after each change, which costs more
  // than rendering a long conversation, so only the placeholder goes in one.
  const content =
    detail !== undefined && (arriving || !crew.pending) ? (
      <ThreadView
        detail={detail}
        crewDelegation={crew.delegation}
        jumpTurnId={search.turnId}
        onJumpHandled={() =>
          void navigate({ ...threadLocation(threadId), search: {}, replace: true })
        }
        onOpenThread={(childThreadId) => {
          const remote = links.find((link) => link.childThreadId === childThreadId)?.remote;
          void navigate(threadLocation(remote?.threadId ?? childThreadId));
        }}
      />
    ) : arriving ? null : (
      <Skeleton loading label="Loading thread" className="skullet-fill">
        <ConversationPageSkeleton
          showBreadcrumb
          footer={
            thread !== undefined
              ? {
                  runtime: thread.runtime,
                  branch: thread.branch,
                  modelLabel: formatModelSlug(thread.modelSelection.model),
                }
              : undefined
          }
        />
      </Skeleton>
    );
  if (thread === undefined) return content;

  return (
    <ThreadPanels
      thread={thread}
      turns={detail?.turns}
      titleSlot={<CaptainTitle thread={thread} />}
      headerMenu={
        <CaptainHeaderControls thread={thread} menu={<ThreadHeaderMenu thread={thread} />} />
      }
      onSendToThread={async (prompt) => {
        await sendTurn(thread.id, { prompt, modelSelection: thread.modelSelection });
      }}
    >
      <LeadIdentityContext value={null}>{content}</LeadIdentityContext>
    </ThreadPanels>
  );
}
