import { threadLocation } from "@/lib/workspaceScope.ts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { findParentAgent } from "@/components/agents/crewModel.ts";
import { useCrewDelegation } from "@/components/thread/CrewBriefCard.tsx";
import { ThreadHeaderMenu } from "@/components/thread/ThreadHeaderMenu.tsx";
import { ThreadPanels } from "@/components/thread/ThreadPanels.tsx";
import { ThreadView } from "@/components/thread/ThreadView.tsx";
import type { TurnSearch } from "@/components/thread/turnSearch.ts";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { ConversationPageSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export function ThreadPage({ threadId, search }: { threadId: string; search: TurnSearch }) {
  const navigate = useNavigate();
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const detail = useThreadDetail(threadId);
  const threadSummary = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const removed = useWorkspaceSelector((s) => s.deletedThreadIds.has(threadId));
  const { loadThreadDetail, setActiveThread, sendTurn } = useWorkspaceActions();
  const [loadError, setLoadError] = useState<string | null>(null);
  const owningAgentId = useWorkspaceSelector(
    (s) => s.agents.find((agent) => agent.primaryThreadId === threadId)?.id,
  );
  const agents = useWorkspaceSelector((s) => s.agents);

  useEffect(() => {
    setActiveThread(threadId);
    return () => {
      setActiveThread(null);
    };
  }, [threadId, setActiveThread]);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    void loadThreadDetail(threadId).catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : "Failed to load thread.");
    });
    return () => {
      active = false;
    };
  }, [threadId, syncEpoch, loadThreadDetail]);

  const crew = useCrewDelegation(threadId);

  if (owningAgentId !== undefined) {
    return (
      <Navigate to="/bots/$agentId" params={{ agentId: owningAgentId }} search={search} replace />
    );
  }

  const unavailable = removed ? "This thread was removed." : loadError;
  if (unavailable !== null) return <UnavailablePage message={unavailable} />;

  const thread = detail?.thread ?? threadSummary;
  // Skullet re-measures everything inside a loaded <Skeleton> after each change, which costs more
  // than rendering a long conversation, so only the placeholder goes in one.
  const content =
    detail !== undefined && !crew.pending ? (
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
    ) : (
      <Skeleton loading label="Loading thread" className="skullet-fill">
        <ConversationPageSkeleton
          showBreadcrumb
          footer={
            thread !== undefined
              ? {
                  runtime: thread.runtime,
                  branch: thread.branch,
                  modelLabel: thread.modelSelection.model,
                }
              : undefined
          }
        />
      </Skeleton>
    );
  if (thread === undefined) return content;

  const crewParent = crew.delegation ? findParentAgent(agents, crew.delegation) : undefined;
  const headerAgent = crewParent ?? agents[0];

  return (
    <ThreadPanels
      thread={thread}
      turns={detail?.turns}
      titleSlot={
        <>
          {headerAgent !== undefined && (
            <BotIdenticon
              avatar={botAvatarFor(headerAgent)}
              size="sm"
              className="size-5 shrink-0"
            />
          )}
          <h1 className="min-w-0 truncate text-[0.875rem] font-medium tracking-[-0.01em] text-fg">
            {thread.title}
          </h1>
        </>
      }
      headerMenu={<ThreadHeaderMenu thread={thread} />}
      onSendToThread={async (prompt) => {
        await sendTurn(thread.id, { prompt, modelSelection: thread.modelSelection });
      }}
    >
      {content}
    </ThreadPanels>
  );
}
