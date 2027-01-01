import { omitUndefined } from "@scuttle/shared/object";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  AgentDelegation,
  InteractionMode,
  ModelSelection,
  ThreadDetail,
  ThreadRuntime,
} from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { motion } from "motion/react";
import { useRef, useState } from "react";
import { findParentAgent } from "@/components/agents/crewModel.ts";
import { CaptainComposerDock } from "@/components/captains/integration/CaptainComposerDock.tsx";
import {
  CaptainStreamEnhancements,
  TurnAskPills,
} from "@/components/captains/integration/CaptainStreamEnhancements.tsx";
import { useCaptainSubmit } from "@/components/captains/integration/useCaptainSubmit.ts";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import {
  CompactingNoticeContext,
  resolveCompactingNotice,
} from "@/components/thread/CompactingRow.tsx";
import { ContextTailDividers } from "@/components/thread/ContextClearedDivider.tsx";
import { useClearThread } from "@/components/thread/useClearThread.ts";
import {
  type ComposerSubmitOutcome,
  queuedInsteadOfSteerNotice,
  toSubmitOutcome,
} from "@/components/home/ComposerBottomBar.tsx";
import { threadDraftKey } from "@/components/home/composerDrafts.ts";
import { ThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { estimateContextUsage } from "@/components/home/contextUsage.ts";
import { QueuedTurnBubbles, useQueuedTurns } from "@/components/thread/QueuedTurnBubbles.tsx";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import { useThreadLocationControls } from "@/components/home/useThreadLocationControls.ts";
import { VoiceNoticeStack } from "@/components/speech/VoiceNoticeStack.tsx";
import { WorktreeSetupNotice } from "@/components/home/WorktreeSetupNotice.tsx";
import { threadComposerId } from "@/components/shell/composerIds.ts";
import { briefTurnId, CrewBriefCard } from "@/components/thread/CrewBriefCard.tsx";
import { RewindDialog, useRewindFlow } from "@/components/thread/RewindDialog.tsx";
import { ScrollToEndButton } from "@/components/thread/ScrollToEndButton.tsx";
import { BotLiveTail } from "@/components/agents/BotLiveTail.tsx";
import { crewRowFor, lastWorkerStopped } from "@/components/agents/crewRowFor.tsx";
import { usePlacedTurns } from "@/components/agents/usePlacedTurns.ts";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { useCrew } from "@/components/thread/crew/useCrew.ts";
import { ThreadNotices } from "@/components/thread/ThreadNotices.tsx";
import { threadNotices } from "@/components/thread/threadNotices.ts";
import { ThreadTurnList } from "@/components/thread/ThreadTurnList.tsx";
import { useTranscriptSelection } from "@/components/thread/useTranscriptSelection.ts";
import { MovedRows, PendingMoveRow } from "@/components/environment/MoveRow.tsx";
import { placeHandoffs } from "@/components/environment/handoffPlacement.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { visibleConversationTurns } from "@/components/thread/conversationTurns.ts";
import { findPendingQuestion } from "@/components/thread/questionModel.ts";
import { BareKeyProjectContext } from "@/components/thread/entityScope.ts";
import { useWaitingOn, WaitingAnnouncement } from "@/components/thread/WaitingAnnouncement.tsx";
import { useStickToBottom } from "@/components/thread/useStickToBottom.ts";
import { useTurnJump } from "@/components/thread/useTurnJump.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { HeightStepContext, HoldEndContext } from "@/lib/useMeasuredHeight.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const EMPTY_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

interface ThreadViewProps {
  readonly detail: ThreadDetail;
  readonly crewDelegation: AgentDelegation | undefined;
  /** The turn a search hit asked for, until `onJumpHandled` clears the request. */
  readonly jumpTurnId: string | undefined;
  readonly onJumpHandled: () => void;
  readonly onOpenThread: (threadId: string) => void;
}

/**
 * The conversation and composer for one thread. It stays mounted across a switch, so every state
 * it owns is scoped to the thread ID and the hooks it calls reset from their own key props.
 */
export function ThreadView({
  detail,
  crewDelegation,
  jumpTurnId,
  onJumpHandled,
  onOpenThread,
}: ThreadViewProps) {
  const remote = useWorkspaceTarget().kind === "remote";
  const connecting = useWorkspaceSelector((state) => state.loading) && remote;
  const providers = useWorkspaceSelector((s) => s.providers);
  const { sendTurn, interruptTurn, stopWorkers, updateThread, compactThread, respondApproval } =
    useWorkspaceActions();
  const scopedThreadId = detail.thread.id;
  const [notice, setNotice] = useState<{
    readonly threadId: string;
    readonly error: string | null;
  }>({ threadId: scopedThreadId, error: null });
  const [compaction, setCompaction] = useState<{
    readonly threadId: string;
    readonly running: boolean;
  }>({ threadId: scopedThreadId, running: false });
  // A switch keeps this view mounted, so thread-owned transients clear in the switching render.
  if (notice.threadId !== scopedThreadId) setNotice({ threadId: scopedThreadId, error: null });
  if (compaction.threadId !== scopedThreadId) {
    setCompaction({ threadId: scopedThreadId, running: false });
  }
  const submitError = notice.threadId === scopedThreadId ? notice.error : null;
  const manualCompacting = compaction.threadId === scopedThreadId && compaction.running;
  const setSubmitError = (error: string | null) => setNotice({ threadId: scopedThreadId, error });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useWheelScrollGuard(scrollRef);
  useTranscriptSelection(scrollRef);
  const detailSettled = useWorkspaceSelector(
    (s) => s.threadDetailEpochs[detail.thread.id] === s.syncEpoch,
  );

  const { thread } = detail;
  useComposerFocusRetention(threadComposerId(thread.id), scrollRef);
  const turns = visibleConversationTurns(detail.turns);
  const placedTurns = usePlacedTurns(turns);
  const handoffs = placeHandoffs(detail.environmentHandoffs, placedTurns);
  const { isAtBottom, scrollToBottom, unpin, scrollHold, layoutStepped } = useStickToBottom(
    scrollRef,
    contentRef,
    turns,
    thread.id,
  );
  const revealTurnId = useTurnJump({
    turnId: jumpTurnId,
    settled: detailSettled,
    turns,
    scrollRef,
    unpin,
    onHandled: onJumpHandled,
  });
  const isRunning = isThreadBusy(thread.status);
  const queue = useQueuedTurns({
    detail,
    running: isRunning,
    composerRef,
    onError: setSubmitError,
  });
  const waiting = useWaitingOn(thread, detail.turns);
  const live = useThreadLive(thread.id);
  // Once the server reports the compaction, its own events say when it ends.
  if (manualCompacting && live?.activity.kind === "compacting") {
    setCompaction({ threadId: scopedThreadId, running: false });
  }
  const compactingNotice = resolveCompactingNotice({
    live,
    turns: detail.turns,
    manualCompacting,
  });
  const compacting = compactingNotice !== null;
  // A running turn shows the notice in place of its work row, so nothing below it moves.
  const tailNotice = turns.some((turn) => turn.status === "running") ? null : compactingNotice;
  const delegations = useWorkspaceSelector(
    (s) => s.threadDelegations[thread.id] ?? EMPTY_DELEGATIONS,
  );
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const crewRow = crewRowFor({ threadId: thread.id, turns, delegations, crew });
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

  const captain = useCaptainSubmit({ thread, onError: setSubmitError });

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome> => {
    setSubmitError(null);
    try {
      const edited = await queue.submitEdit(payload);
      if (edited !== null) return edited;
      const cleared = clear.submitClear(payload);
      if (cleared !== null) return cleared;
      const captained = await captain(payload);
      if (captained !== null) return captained;
      if (payload.mode !== "queue") scrollToBottom();
      const result = await sendTurn(thread.id, {
        prompt: payload.prompt,
        modelSelection: payload.modelSelection,
        ...omitUndefined({ mode: payload.mode }),
        ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
        ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
      });
      setSubmitError(queuedInsteadOfSteerNotice(payload.mode, result));
      return toSubmitOutcome(result, queue.bubbles.items);
    } catch (error) {
      setSubmitError(describeApiError(error, "Failed to send message."));
      return { kind: "failed" };
    }
  };

  const handleCompact = (focus?: string): ComposerSubmitOutcome => {
    if (compacting || isRunning) {
      setSubmitError(
        compacting ? "Already compacting." : "Stop the running turn before compacting.",
      );
      return { kind: "failed" };
    }
    setSubmitError(null);
    setCompaction({ threadId: scopedThreadId, running: true });
    void compactThread(scopedThreadId, focus ? { focus } : {})
      .catch((error: unknown) => {
        setSubmitError(describeApiError(error, "Failed to compact thread."));
      })
      .finally(() => {
        setCompaction({ threadId: scopedThreadId, running: false });
      });
    return { kind: "started" };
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

  return (
    <HeightStepContext value={layoutStepped}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <motion.div
          ref={scrollRef}
          layoutScroll
          data-transcript-scroller=""
          className="scroll-fade-y flex flex-1 flex-col overflow-y-auto px-4 pt-8 pb-8 [scrollbar-gutter:stable_both-edges]"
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
              <MovedRows handoffs={handoffs.leading} />
              <CompactingNoticeContext value={compactingNotice}>
                <ThreadTurnList
                  providers={providers}
                  turns={turns}
                  allTurns={detail.turns}
                  threadId={thread.id}
                  scrollRef={scrollRef}
                  scrollHold={scrollHold}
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
                      <TurnAskPills turnId={turnId} />
                      <MovedRows handoffs={handoffs.afterTurn.get(turnId)} />
                    </>
                  )}
                />
              </CompactingNoticeContext>
              <ContextTailDividers
                key={`tail-${thread.id}`}
                movedSince={handoffs.afterTurn.has(turns.at(-1)?.id ?? "")}
                turns={detail.turns}
                thread={thread}
                providers={providers}
                notice={tailNotice}
              />
              <HoldEndContext value={scrollHold.holdEnd}>
                <BotLiveTail
                  crewRow={crewRow}
                  crewStopped={lastWorkerStopped(thread.id, delegations)}
                  crew={crew}
                  returnFocusId={threadComposerId(thread.id)}
                  onOpenWorker={onOpenThread}
                />
                <PendingMoveRow thread={thread} />
                <CaptainStreamEnhancements
                  key={thread.id}
                  thread={thread}
                  turnIds={turns.map(({ id }) => id)}
                  scrollRef={scrollRef}
                  composerRef={composerRef}
                />
                {thread.captain === undefined && (
                  <QueuedTurnBubbles key={turns.at(-1)?.id ?? thread.id} {...queue.bubbles} />
                )}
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

      <ComposerDock threadId={thread.id}>
        {status.location?.setupFailure != null && (
          <WorktreeSetupNotice
            setup={status.location.setupFailure}
            onDismiss={status.location.onDismissSetupFailure}
          />
        )}
        <ThreadNotices
          notices={threadNotices({
            submitError,
            thread,
            turns: detail.turns,
          })}
        />
        {!thread.environment && (
          <CaptainComposerDock thread={thread} queue={queue.bubbles}>
            {(answerPlaceholder) => (
              <VoiceNoticeStack>
                <Composer
                  ref={composerRef}
                  id={threadComposerId(thread.id)}
                  draftKey={threadDraftKey(thread.id)}
                  placeholder={answerPlaceholder}
                  question={
                    pendingQuestion && {
                      approval: pendingQuestion,
                      onRespond: (approvalId, input) =>
                        respondApproval(thread.id, approvalId, input),
                    }
                  }
                  providers={providers}
                  modelSelection={thread.modelSelection}
                  onModelSelectionChange={handleModelSelectionChange}
                  running={isRunning}
                  stoppable={waiting !== null}
                  disabled={connecting}
                  onSubmit={handleSubmit}
                  onStop={isRunning ? handleStop : handleStopWorkers}
                  interactionMode={thread.interactionMode}
                  onInteractionModeChange={handleInteractionModeChange}
                  onCompact={handleCompact}
                  onClear={clear.onClear}
                  threadCommands
                  filesRoot={thread.cwd}
                  environment={<ThreadEnvironmentPill subject={{ kind: "thread", thread }} />}
                  status={status}
                  contextUsage={contextUsage}
                  compacting={compacting}
                  threadCompactAtTokens={thread.compactAtTokens}
                  onCompactAtChange={(tokens) =>
                    updateThread(thread.id, { compactAtTokens: tokens }).then(() => undefined)
                  }
                />
              </VoiceNoticeStack>
            )}
          </CaptainComposerDock>
        )}
      </ComposerDock>
      <RewindDialog {...rewind.dialog} />
    </HeightStepContext>
  );
}
