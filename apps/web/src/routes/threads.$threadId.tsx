import { Stop as StopIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  AgentDelegation,
  InteractionMode,
  ModelSelection,
  ThreadDetail,
  ThreadRuntime,
} from "@scuttle/contracts";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { findParentAgent } from "@/components/agents/crewModel.ts";
import { ThreadGitPopover } from "@/components/git/ThreadGitPopover.tsx";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import {
  type ComposerSubmitOutcome,
  toSubmitOutcome,
} from "@/components/home/ComposerBottomBar.tsx";
import { estimateContextUsage } from "@/components/home/contextUsage.ts";
import { QueuedTurnsTray, useQueuedTurnsTray } from "@/components/home/QueuedTurnsTray.tsx";
import { useThreadLocationControls } from "@/components/home/useThreadLocationControls.ts";
import { WorktreeSetupNotice } from "@/components/home/WorktreeSetupNotice.tsx";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import { WorkspaceHeaderActions } from "@/components/shell/WorkspaceHeaderContext.tsx";
import {
  briefTurnId,
  CrewBriefCard,
  useCrewDelegation,
} from "@/components/thread/CrewBriefCard.tsx";
import { RewindDialog, useRewindFlow } from "@/components/thread/RewindDialog.tsx";
import { ScrollToEndButton } from "@/components/thread/ScrollToEndButton.tsx";
import { ThreadDelegationsBar } from "@/components/thread/ThreadDelegationsBar.tsx";
import {
  SidePaneHeaderButtons,
  ThreadSidePane,
  useThreadSidePane,
} from "@/components/thread/ThreadSidePane.tsx";
import {
  computeInitialVisibleStart,
  expandVisibleStart,
  INITIAL_VISIBLE_TURNS,
  LOAD_EARLIER_BATCH,
  ThreadTurnList,
} from "@/components/thread/ThreadTurnList.tsx";
import { QuestionPromptPanel } from "@/components/thread/QuestionPromptPanel.tsx";
import { visibleConversationTurns } from "@/components/thread/conversationTurns.ts";
import { findPendingQuestion } from "@/components/thread/questionModel.ts";
import { BareKeyProjectContext } from "@/components/thread/entityScope.ts";
import {
  useWaitingOn,
  WaitingAnnouncement,
  WaitingLine,
} from "@/components/thread/WaitingLine.tsx";
import { useStickToBottom } from "@/components/thread/useStickToBottom.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  ConversationPageSkeleton,
  RoutePendingSkeleton,
} from "@/components/ui/SkeletonSamples.tsx";
import { easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

export const Route = createFileRoute("/threads/$threadId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  const detail = useThreadDetail(threadId);
  const threadSummary = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const removed = useWorkspaceSelector((s) => s.deletedThreadIds.has(threadId));
  const { loadThreadDetail, setActiveThread } = useWorkspaceActions();
  const [loadError, setLoadError] = useState<string | null>(null);
  const owningAgentId = useWorkspaceSelector(
    (s) => s.agents.find((agent) => agent.primaryThreadId === threadId)?.id,
  );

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
    return <Navigate to="/agents/$agentId" params={{ agentId: owningAgentId }} replace />;
  }

  const unavailable = removed ? "This thread was removed." : loadError;
  if (unavailable !== null) return <UnavailablePage message={unavailable} />;

  const ready = detail !== undefined && !crew.pending;

  return (
    <Skeleton loading={!ready} label="Loading thread" className="skullet-fill">
      {ready && detail ? (
        <ThreadView detail={detail} crewDelegation={crew.delegation} />
      ) : (
        <ConversationPageSkeleton
          showBreadcrumb
          footer={
            threadSummary !== undefined
              ? {
                  runtime: threadSummary.runtime,
                  branch: threadSummary.branch,
                  modelLabel: threadSummary.modelSelection.model,
                }
              : undefined
          }
        />
      )}
    </Skeleton>
  );
}

function ThreadView({
  detail,
  crewDelegation,
}: {
  readonly detail: ThreadDetail;
  readonly crewDelegation: AgentDelegation | undefined;
}) {
  const providers = useWorkspaceSelector((s) => s.providers);
  const { sendTurn, interruptTurn, updateThread, compactThread, respondApproval } =
    useWorkspaceActions();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useWheelScrollGuard(scrollRef);

  const { thread } = detail;
  const turns = visibleConversationTurns(detail.turns);
  const [visibleWindow, setVisibleWindow] = useState<{
    readonly threadId: string;
    readonly start: number;
  }>(() => ({
    threadId: thread.id,
    start: computeInitialVisibleStart(turns.length, INITIAL_VISIBLE_TURNS),
  }));
  const visibleStart =
    visibleWindow.threadId === thread.id
      ? Math.min(visibleWindow.start, turns.length)
      : computeInitialVisibleStart(turns.length, INITIAL_VISIBLE_TURNS);

  const handleLoadEarlier = () => {
    setVisibleWindow((prev) => {
      const base =
        prev.threadId === thread.id
          ? Math.min(prev.start, turns.length)
          : computeInitialVisibleStart(turns.length, INITIAL_VISIBLE_TURNS);
      return {
        threadId: thread.id,
        start: expandVisibleStart(base, LOAD_EARLIER_BATCH),
      };
    });
  };

  const { isAtBottom, scrollToBottom, anchoredTurnId, anchoredTurnMinHeightPx } = useStickToBottom(
    scrollRef,
    contentRef,
    turns,
    thread.id,
  );
  const isRunning = thread.status.kind === "running" || thread.status.kind === "needs-input";
  const queue = useQueuedTurnsTray({
    detail,
    running: isRunning,
    composerRef,
    onError: setSubmitError,
  });
  const waiting = useWaitingOn(thread, detail.turns);
  const rewind = useRewindFlow({ detail, composerRef });
  const sidePane = useThreadSidePane(thread.id);
  const agents = useWorkspaceSelector((s) => s.agents);
  const crewParent = crewDelegation ? findParentAgent(agents, crewDelegation) : undefined;
  const pendingQuestion = findPendingQuestion(detail.turns);
  const contextUsage = estimateContextUsage({
    turns: detail.turns,
    model: thread.modelSelection.model,
    ...(thread.lastUsage ? { lastUsage: thread.lastUsage } : {}),
    ...(thread.sessionEpoch !== undefined ? { sessionEpoch: thread.sessionEpoch } : {}),
    ...(thread.activeSummary ? { activeSummary: thread.activeSummary } : {}),
  });

  const handleRuntimeUpdate = (runtime: ThreadRuntime) => updateThread(thread.id, { runtime });

  const status = useThreadLocationControls({
    thread,
    disabled: false,
    onRuntimeUpdate: handleRuntimeUpdate,
    onError: setSubmitError,
  });

  const handleModelSelectionChange = (modelSelection: ModelSelection) => {
    setSubmitError(null);
    void updateThread(thread.id, { modelSelection }).catch((error: unknown) => {
      setSubmitError(describeApiError(error, "Could not update model."));
    });
  };

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome> => {
    setSubmitError(null);
    try {
      const edited = await queue.submitEdit(payload);
      if (edited !== null) return edited;
      if (payload.mode !== "queue") scrollToBottom();
      const result = await sendTurn(thread.id, {
        prompt: payload.prompt,
        modelSelection: payload.modelSelection,
        ...(payload.mode !== undefined ? { mode: payload.mode } : {}),
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
      });
      return toSubmitOutcome(result, queue.tray.items);
    } catch (error) {
      setSubmitError(describeApiError(error, "Failed to send message."));
      return { kind: "failed" };
    }
  };

  const handleCompact = () => {
    if (compacting || isRunning) return;
    setSubmitError(null);
    setCompacting(true);
    void compactThread(thread.id)
      .catch((error: unknown) => {
        setSubmitError(describeApiError(error, "Failed to compact thread."));
      })
      .finally(() => {
        setCompacting(false);
      });
  };

  const handleStop = () => {
    void interruptTurn(thread.id);
  };

  const handleInteractionModeChange = (interactionMode: InteractionMode) => {
    void updateThread(thread.id, { interactionMode });
  };

  const software = isSoftwareRenderer();
  const gitTarget = { projectId: thread.projectId, threadId: thread.id };
  const gitRefreshKey = `${thread.status.kind === "idle" ? detail.turns.length : "busy"}:${thread.branch}:${thread.runtime}`;

  return (
    <div className="@container relative flex min-h-0 flex-1 overflow-hidden">
      <section
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", sidePane.fullscreen && "hidden")}
      >
        <WorkspaceHeaderActions>
          <ThreadGitPopover
            target={gitTarget}
            fallbackBranch={thread.branch}
            refreshKey={gitRefreshKey}
            paused={isRunning}
          />
          {isRunning && (
            <Button variant="destructive" size="md" onClick={handleStop}>
              <Icon icon={StopIcon} />
              Stop
            </Button>
          )}
          <SidePaneHeaderButtons sidePane={sidePane} />
        </WorkspaceHeaderActions>

        <motion.div
          key={thread.id}
          initial={software ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={software ? { duration: 0 } : { duration: 0.11, ease: easeOut }}
          className="relative flex min-h-0 flex-1 flex-col"
        >
          <div
            ref={scrollRef}
            className="scroll-fade-y flex-1 overflow-y-auto px-4 pt-8 pb-10 [scrollbar-gutter:stable_both-edges]"
          >
            <BareKeyProjectContext value={thread.projectId}>
              <div ref={contentRef} className="mx-auto w-full max-w-composer">
                {crewDelegation !== undefined && (
                  <CrewBriefCard thread={thread} delegation={crewDelegation} />
                )}
                <ThreadDelegationsBar threadId={thread.id} hideRunningCount={waiting !== null} />
                <ThreadTurnList
                  turns={turns}
                  allTurns={detail.turns}
                  threadId={thread.id}
                  scrollRef={scrollRef}
                  visibleStart={visibleStart}
                  anchoredTurnId={anchoredTurnId}
                  anchoredTurnMinHeightPx={anchoredTurnMinHeightPx}
                  onLoadEarlier={handleLoadEarlier}
                  checkpoints={detail.checkpoints}
                  visualizations={detail.visualizations}
                  onRewind={isRunning ? undefined : rewind.requestRewind}
                  hidePromptTurnId={briefTurnId(turns, crewDelegation)}
                  agentPromptAuthor={crewParent?.name}
                  endContent={waiting !== null && <WaitingLine waiting={waiting} />}
                  onRespondApproval={respondApproval}
                />
                <WaitingAnnouncement key={thread.id} waiting={waiting} />
              </div>
            </BareKeyProjectContext>
          </div>
          <ScrollToEndButton visible={!isAtBottom} onClick={scrollToBottom} />
        </motion.div>

        <div className="shrink-0 px-4 pt-0 pb-6">
          <div className="mx-auto w-full max-w-composer space-y-2">
            {status.location?.setupFailure != null && (
              <WorktreeSetupNotice
                setup={status.location.setupFailure}
                onDismiss={status.location.onDismissSetupFailure}
              />
            )}
            {submitError && (
              <div className="rounded-control border border-danger/30 bg-danger/10 px-3 py-1.5 text-label text-danger">
                {submitError}
              </div>
            )}
            <div>
              <QueuedTurnsTray {...queue.tray} />
              <QuestionPromptPanel
                approval={pendingQuestion}
                returnFocusId={`composer-${thread.id}`}
                onRespond={(approvalId, input) => respondApproval(thread.id, approvalId, input)}
              />
              <Composer
                ref={composerRef}
                id={`composer-${thread.id}`}
                draftKey={`thread:${thread.id}`}
                compact
                providers={providers}
                modelSelection={thread.modelSelection}
                onModelSelectionChange={handleModelSelectionChange}
                running={isRunning}
                onSubmit={handleSubmit}
                onStop={handleStop}
                interactionMode={thread.interactionMode}
                onInteractionModeChange={handleInteractionModeChange}
                onCompact={compacting ? undefined : handleCompact}
                filesRoot={thread.cwd}
                status={status}
                contextUsage={contextUsage}
                threadCompactAtTokens={thread.compactAtTokens}
                onCompactAtChange={(tokens) =>
                  updateThread(thread.id, { compactAtTokens: tokens }).then(() => undefined)
                }
              />
            </div>
          </div>
        </div>
        <RewindDialog {...rewind.dialog} />
      </section>
      <ThreadSidePane
        sidePane={sidePane}
        threadId={thread.id}
        projectId={thread.projectId}
        gitTarget={gitTarget}
        gitRefreshKey={gitRefreshKey}
        gitPaused={isRunning}
        onSendToThread={async (prompt) => {
          await sendTurn(thread.id, { prompt, modelSelection: thread.modelSelection });
        }}
      />
    </div>
  );
}
