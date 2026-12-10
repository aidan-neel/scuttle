import { omitUndefined } from "@scuttle/shared/object";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  AgentDelegation,
  InteractionMode,
  ModelSelection,
  RuntimeMode,
  ThreadDetail,
  ThreadRuntime,
} from "@scuttle/contracts";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "skullet/react";
import { findParentAgent } from "@/components/agents/crewModel.ts";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import {
  ContextClearedDivider,
  isContextClearedTail,
} from "@/components/thread/ContextClearedDivider.tsx";
import { useClearThread } from "@/components/thread/useClearThread.ts";
import {
  type ComposerSubmitOutcome,
  queuedInsteadOfSteerNotice,
  toSubmitOutcome,
} from "@/components/home/ComposerBottomBar.tsx";
import { threadDraftKey } from "@/components/home/composerDrafts.ts";
import { ThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { estimateContextUsage } from "@/components/home/contextUsage.ts";
import { QueuedTurnsTray, useQueuedTurnsTray } from "@/components/home/QueuedTurnsTray.tsx";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import { useThreadLocationControls } from "@/components/home/useThreadLocationControls.ts";
import { VoiceNoticeStack } from "@/components/speech/VoiceNoticeStack.tsx";
import { WorktreeSetupNotice } from "@/components/home/WorktreeSetupNotice.tsx";
import { threadComposerId } from "@/components/shell/composerIds.ts";
import { UnavailablePage } from "@/components/shell/UnavailablePage.tsx";
import {
  briefTurnId,
  CrewBriefCard,
  useCrewDelegation,
} from "@/components/thread/CrewBriefCard.tsx";
import { RewindDialog, useRewindFlow } from "@/components/thread/RewindDialog.tsx";
import { ScrollToEndButton } from "@/components/thread/ScrollToEndButton.tsx";
import { BotLiveTail } from "@/components/agents/BotLiveTail.tsx";
import { groupCrewRounds } from "@/components/agents/crewRounds.ts";
import { useCrewTail, usePlacedTurns } from "@/components/agents/useCrewTail.tsx";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { useCrew } from "@/components/thread/crew/useCrew.ts";
import { ThreadHeaderMenu } from "@/components/thread/ThreadHeaderMenu.tsx";
import { ThreadPanels } from "@/components/thread/ThreadPanels.tsx";
import { ThreadNotices } from "@/components/thread/ThreadNotices.tsx";
import { threadNotices } from "@/components/thread/threadNotices.ts";
import { ThreadTurnList } from "@/components/thread/ThreadTurnList.tsx";
import { useTranscriptSelection } from "@/components/thread/useTranscriptSelection.ts";
import { EnvironmentHandoffList } from "@/components/environment/EnvironmentHandoffCard.tsx";
import { placeHandoffs } from "@/components/environment/handoffPlacement.ts";
import { RemoteThreadNotice } from "@/components/environment/RemoteThreadNotice.tsx";
import { parseTurnSearch } from "@/components/thread/turnSearch.ts";
import { visibleConversationTurns } from "@/components/thread/conversationTurns.ts";
import { findPendingQuestion } from "@/components/thread/questionModel.ts";
import { BareKeyProjectContext } from "@/components/thread/entityScope.ts";
import { useWaitingOn, WaitingAnnouncement } from "@/components/thread/WaitingLine.tsx";
import { useStickToBottom } from "@/components/thread/useStickToBottom.ts";
import { useTurnJump } from "@/components/thread/useTurnJump.ts";
import {
  ConversationPageSkeleton,
  RoutePendingSkeleton,
} from "@/components/ui/SkeletonSamples.tsx";
import { useCrewRailOpen } from "@/lib/crewRail.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { HeightStepContext, HoldEndContext } from "@/lib/useMeasuredHeight.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const EMPTY_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

export const Route = createFileRoute("/threads/$threadId")({
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: RoutePendingSkeleton,
  validateSearch: parseTurnSearch,
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  const search = Route.useSearch();
  const detail = useThreadDetail(threadId);
  const threadSummary = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const removed = useWorkspaceSelector((s) => s.deletedThreadIds.has(threadId));
  const { loadThreadDetail, setActiveThread, sendTurn } = useWorkspaceActions();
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
      <ThreadView key={detail.thread.id} detail={detail} crewDelegation={crew.delegation} />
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

  return (
    <ThreadPanels
      thread={thread}
      turns={detail?.turns}
      headerMenu={<ThreadHeaderMenu thread={thread} />}
      onSendToThread={async (prompt) => {
        await sendTurn(thread.id, { prompt, modelSelection: thread.modelSelection });
      }}
    >
      {content}
    </ThreadPanels>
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
  const { sendTurn, interruptTurn, stopWorkers, updateThread, compactThread, respondApproval } =
    useWorkspaceActions();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useWheelScrollGuard(scrollRef);
  useTranscriptSelection(scrollRef);
  const { turnId: jumpTurnId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const detailSettled = useWorkspaceSelector(
    (s) => s.threadDetailEpochs[detail.thread.id] === s.syncEpoch,
  );

  const { thread } = detail;
  useComposerFocusRetention(threadComposerId(thread.id), scrollRef);
  const turns = visibleConversationTurns(detail.turns);
  const placedTurns = usePlacedTurns(turns);
  const handoffs = placeHandoffs(detail.environmentHandoffs, placedTurns);
  const { isAtBottom, scrollToBottom, unpin, anchoredTurnId, scrollHold, layoutStepped } =
    useStickToBottom(scrollRef, contentRef, turns, thread.id);
  const revealTurnId = useTurnJump({
    turnId: jumpTurnId,
    settled: detailSettled,
    turns,
    scrollRef,
    unpin,
    onHandled: () => void navigate({ search: {}, replace: true }),
  });
  const isRunning = thread.status.kind === "running" || thread.status.kind === "needs-input";
  const queue = useQueuedTurnsTray({
    detail,
    running: isRunning,
    composerRef,
    onError: setSubmitError,
  });
  const waiting = useWaitingOn(thread, detail.turns);
  const live = useThreadLive(thread.id);
  const delegations = useWorkspaceSelector(
    (s) => s.threadDelegations[thread.id] ?? EMPTY_DELEGATIONS,
  );
  const crewRounds = groupCrewRounds(
    placedTurns,
    delegations.filter((d) => d.parentThreadId === thread.id),
  );
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const railOpen = useCrewRailOpen();
  const { liveTail, turnCrewRow } = useCrewTail({
    turns,
    rounds: crewRounds,
    crew,
    waiting: waiting !== null,
    railOpen,
  });
  const rewind = useRewindFlow({ detail, composerRef });
  const agents = useWorkspaceSelector((s) => s.agents);
  const crewParent = crewDelegation ? findParentAgent(agents, crewDelegation) : undefined;
  const pendingQuestion = findPendingQuestion(detail.turns);
  const contextUsage = estimateContextUsage({
    turns: detail.turns,
    model: thread.modelSelection.model,
    lastUsage: thread.lastUsage,
    sessionEpoch: thread.sessionEpoch,
    activeSummary: thread.activeSummary,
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

  const clear = useClearThread({
    threadId: thread.id,
    isRunning,
    compacting,
    onError: setSubmitError,
  });

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome> => {
    setSubmitError(null);
    try {
      const edited = await queue.submitEdit(payload);
      if (edited !== null) return edited;
      const cleared = clear.submitClear(payload);
      if (cleared !== null) return cleared;
      if (payload.mode !== "queue") scrollToBottom();
      const result = await sendTurn(thread.id, {
        prompt: payload.prompt,
        modelSelection: payload.modelSelection,
        ...omitUndefined({ mode: payload.mode }),
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      });
      setSubmitError(queuedInsteadOfSteerNotice(payload.mode, result));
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

  const handleStopWorkers = () => {
    void stopWorkers(thread.id);
  };

  const handleInteractionModeChange = (interactionMode: InteractionMode) => {
    void updateThread(thread.id, { interactionMode });
  };

  const handleRuntimeModeChange = (runtimeMode: RuntimeMode) => {
    setSubmitError(null);
    void updateThread(thread.id, { runtimeMode }).catch((error: unknown) => {
      setSubmitError(describeApiError(error, "Could not change approvals."));
    });
  };

  return (
    <HeightStepContext value={layoutStepped}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <motion.div
          ref={scrollRef}
          layoutScroll
          data-transcript-scroller=""
          className="scroll-fade-y flex flex-1 flex-col overflow-y-auto px-4 pt-8 pb-10 [scrollbar-gutter:stable_both-edges]"
        >
          <BareKeyProjectContext value={thread.projectId}>
            <div
              ref={contentRef}
              data-reading-column=""
              className="relative mx-auto flex w-full max-w-composer flex-col"
            >
              {crewDelegation !== undefined && (
                <CrewBriefCard thread={thread} delegation={crewDelegation} />
              )}
              <EnvironmentHandoffList handoffs={handoffs.leading} />
              <ThreadTurnList
                turns={turns}
                allTurns={detail.turns}
                threadId={thread.id}
                scrollRef={scrollRef}
                scrollHold={scrollHold}
                anchoredTurnId={anchoredTurnId}
                anchorReserve="overflow"
                revealTurnId={revealTurnId}
                checkpoints={detail.checkpoints}
                visualizations={detail.visualizations}
                onRewind={rewind.requestRewind}
                canRewind={!isRunning}
                hidePromptTurnId={briefTurnId(turns, crewDelegation)}
                agentPromptAuthor={crewParent?.name}
                returnFocusId={threadComposerId(thread.id)}
                onRespondApproval={respondApproval}
                renderAfterTurn={(turnId) => (
                  <>
                    <EnvironmentHandoffList handoffs={handoffs.afterTurn.get(turnId)} />
                    {turnCrewRow(turnId)}
                  </>
                )}
              />
              <ContextClearedDivider visible={isContextClearedTail(detail.turns, thread)} />
              <HoldEndContext value={scrollHold.holdEnd}>
                <BotLiveTail
                  {...liveTail}
                  crew={crew}
                  returnFocusId={threadComposerId(thread.id)}
                  onOpenWorker={(childThreadId) =>
                    void navigate({
                      to: "/threads/$threadId",
                      params: { threadId: childThreadId },
                    })
                  }
                />
              </HoldEndContext>
            </div>
          </BareKeyProjectContext>
        </motion.div>
        <WaitingAnnouncement waiting={waiting} />
        <ScrollToEndButton
          visible={!isAtBottom}
          onClick={scrollToBottom}
          scrollRef={scrollRef}
          turns={detail.turns}
          unpin={unpin}
        />
      </div>

      <ComposerDock>
        {status.location?.setupFailure != null && (
          <WorktreeSetupNotice
            setup={status.location.setupFailure}
            onDismiss={status.location.onDismissSetupFailure}
          />
        )}
        <RemoteThreadNotice subject={{ kind: "thread", thread }} />
        <ThreadNotices
          notices={threadNotices({
            submitError,
            status: thread.status,
            turns: detail.turns,
          })}
        />
        <VoiceNoticeStack>
          <QueuedTurnsTray {...queue.tray} />
          <Composer
            ref={composerRef}
            id={threadComposerId(thread.id)}
            draftKey={threadDraftKey(thread.id)}
            compact
            question={
              pendingQuestion && {
                approval: pendingQuestion,
                onRespond: (approvalId, input) => respondApproval(thread.id, approvalId, input),
              }
            }
            providers={providers}
            modelSelection={thread.modelSelection}
            onModelSelectionChange={handleModelSelectionChange}
            running={isRunning}
            stoppable={waiting !== null}
            onSubmit={handleSubmit}
            onStop={isRunning ? handleStop : handleStopWorkers}
            interactionMode={thread.interactionMode}
            onInteractionModeChange={handleInteractionModeChange}
            runtimeMode={thread.runtimeMode}
            onRuntimeModeChange={handleRuntimeModeChange}
            onCompact={compacting ? undefined : handleCompact}
            onClear={clear.onClear}
            filesRoot={thread.cwd}
            environment={<ThreadEnvironmentPill subject={{ kind: "thread", thread }} />}
            status={status}
            contextUsage={contextUsage}
            threadCompactAtTokens={thread.compactAtTokens}
            onCompactAtChange={(tokens) =>
              updateThread(thread.id, { compactAtTokens: tokens }).then(() => undefined)
            }
          />
        </VoiceNoticeStack>
      </ComposerDock>
      <RewindDialog {...rewind.dialog} />
    </HeightStepContext>
  );
}
