import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, InteractionMode, ModelSelection, ThreadDetail } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useRef, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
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
import { agentDraftKey, threadDraftKey } from "@/components/home/composerDrafts.ts";
import { ThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { estimateContextUsage } from "@/components/home/contextUsage.ts";
import { QueuedTurnBubbles, useQueuedTurns } from "@/components/thread/QueuedTurnBubbles.tsx";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import { agentComposerId } from "@/components/shell/AppShell.tsx";
import { RewindDialog, useRewindFlow } from "@/components/thread/RewindDialog.tsx";
import { ScrollToEndButton } from "@/components/thread/ScrollToEndButton.tsx";
import { ThreadNotices } from "@/components/thread/ThreadNotices.tsx";
import { threadNotices } from "@/components/thread/threadNotices.ts";
import { ThreadTurnList } from "@/components/thread/ThreadTurnList.tsx";
import { useTranscriptSelection } from "@/components/thread/useTranscriptSelection.ts";
import { MovedRows, PendingMoveRow } from "@/components/environment/MoveRow.tsx";
import { placeHandoffs } from "@/components/environment/handoffPlacement.ts";
import { VoiceNoticeStack } from "@/components/speech/VoiceNoticeStack.tsx";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { leadConversationTurns } from "@/components/thread/conversationTurns.ts";
import { findPendingQuestion } from "@/components/thread/questionModel.ts";
import { BareKeyProjectContext } from "@/components/thread/entityScope.ts";
import { useStickToBottom } from "@/components/thread/useStickToBottom.ts";
import { useTurnJump } from "@/components/thread/useTurnJump.ts";
import { useWaitingOn, WaitingAnnouncement } from "@/components/thread/WaitingAnnouncement.tsx";
import { useCrew } from "@/components/thread/crew/useCrew.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { useThreadLive } from "@/lib/liveStore.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { countCrew } from "@/lib/livePresence.ts";
import { resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { botMoodFor } from "@/lib/botMood.ts";
import { HeightStepContext, HoldEndContext } from "@/lib/useMeasuredHeight.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { AgentIntro } from "./AgentIntro.tsx";
import { BotLiveTail } from "./BotLiveTail.tsx";
import { crewRowFor, lastWorkerStopped } from "./crewRowFor.tsx";
import { usePlacedTurns } from "./usePlacedTurns.ts";
import { useTask } from "./useTask.ts";

interface AgentConversationProps {
  readonly agent: Agent;
  readonly detail: ThreadDetail;
  readonly onViewAgent: (opener: HTMLElement) => void;
  /** A search hit's turn to jump to, cleared by `onHandled`. */
  readonly jump: {
    readonly turnId: string | undefined;
    readonly settled: boolean;
    readonly onHandled: () => void;
  };
}

export function AgentConversation({ agent, detail, onViewAgent, jump }: AgentConversationProps) {
  const remote = useWorkspaceTarget().kind === "remote";
  const connecting = useWorkspaceSelector((state) => state.loading) && remote;
  const providers = useWorkspaceSelector((s) => s.providers);
  const work = useWorkspaceSelector((s) => s.agentWork[agent.id]);
  const {
    sendTurn,
    startAgentSetup,
    updateAgent,
    updateThread,
    compactThread,
    interruptTurn,
    stopWorkers,
    respondApproval,
  } = useWorkspaceActions();
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  useWheelScrollGuard(scrollRef);
  useTranscriptSelection(scrollRef);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [manualCompacting, setManualCompacting] = useState(false);
  const introTask = useTask();
  const { thread } = detail;
  const turns = leadConversationTurns(detail);
  const placedTurns = usePlacedTurns(turns);
  const handoffs = placeHandoffs(detail.environmentHandoffs, placedTurns);
  const waiting = useWaitingOn(thread, detail.turns);
  const live = useThreadLive(thread.id);
  // Once the server reports the compaction, its own events say when it ends.
  if (manualCompacting && live?.activity.kind === "compacting") setManualCompacting(false);
  const compactingNotice = resolveCompactingNotice({
    live,
    turns: detail.turns,
    manualCompacting,
  });
  const compacting = compactingNotice !== null;
  const online = useServerOnline();
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const botMood = botMoodFor({
    status: resolveAgentActivityStatus(thread, countCrew(crew.members).working),
    thread,
    lastTurn: detail.turns.at(-1),
    live,
    compacting,
    online,
  });
  const isRunning = isThreadBusy(thread.status);
  const crewRow = crewRowFor({
    threadId: thread.id,
    turns,
    delegations: work?.delegations ?? [],
    crew,
  });
  const avatar = botAvatarFor(agent);
  const composerId = agentComposerId(agent.id);
  useComposerFocusRetention(composerId, scrollRef);
  const queue = useQueuedTurns({
    detail,
    running: isRunning,
    composerRef,
    onError: setSubmitError,
  });
  const rewind = useRewindFlow({ detail, composerRef });
  const pendingQuestion = findPendingQuestion(detail.turns);
  const { isAtBottom, scrollToBottom, unpin, scrollHold, layoutStepped } = useStickToBottom(
    scrollRef,
    contentRef,
    turns,
    thread.id,
  );
  const revealTurnId = useTurnJump({ ...jump, turns, scrollRef, unpin });
  const contextUsage = estimateContextUsage({
    turns: detail.turns,
    model: thread.modelSelection.model,
    lastUsage: thread.lastUsage,
    sessionEpoch: thread.sessionEpoch,
    activeSummary: thread.activeSummary,
  });

  const clear = useClearThread({
    threadId: thread.id,
    isRunning,
    compacting,
    onError: setSubmitError,
  });

  const captain = useCaptainSubmit({ thread, onError: setSubmitError });

  const handleSubmit = async (payload: ComposerSubmitPayload): Promise<ComposerSubmitOutcome> => {
    setSubmitError(null);
    const input = {
      prompt: payload.prompt,
      modelSelection: payload.modelSelection,
      ...(payload.attachments.length > 0 ? { attachments: [...payload.attachments] } : {}),
      ...(payload.promptChips.length > 0 ? { promptChips: [...payload.promptChips] } : {}),
    };
    try {
      const edited = await queue.submitEdit(payload);
      if (edited !== null) return edited;
      const cleared = clear.submitClear(payload);
      if (cleared !== null) return cleared;
      const captained = await captain(payload);
      if (captained !== null) return captained;
      if (payload.mode !== "queue") scrollToBottom();
      const result = await sendTurn(thread.id, {
        ...input,
        ...(payload.mode !== undefined ? { mode: payload.mode } : {}),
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
    setManualCompacting(true);
    void compactThread(thread.id, focus ? { focus } : {})
      .catch((error: unknown) => {
        setSubmitError(describeApiError(error, "Failed to compact thread."));
      })
      .finally(() => {
        setManualCompacting(false);
      });
    return { kind: "started" };
  };

  const handleModelSelectionChange = (modelSelection: ModelSelection) => {
    setSubmitError(null);
    void updateAgent(agent.id, { modelSelection }).catch((error: unknown) => {
      setSubmitError(describeApiError(error, "Could not update model."));
    });
  };

  const handleInteractionModeChange = (interactionMode: InteractionMode) => {
    void updateThread(thread.id, { interactionMode });
  };

  const handleStop = () => {
    void interruptTurn(thread.id);
  };

  const handleStopWorkers = () => {
    void stopWorkers(thread.id);
  };

  const startIntroduction = () => {
    void introTask.run(() => startAgentSetup(agent.id), "Could not start introduction.");
  };

  return (
    <HeightStepContext value={layoutStepped}>
      <div key={agent.id} className="relative flex min-h-0 flex-1 flex-col">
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
              className="relative mx-auto flex w-full max-w-composer flex-col transition-none"
            >
              <header className="relative isolate flex flex-col items-center pt-1 pb-6 text-center">
                <button
                  type="button"
                  tabIndex={0}
                  aria-label={`View ${agent.name} profile`}
                  onClick={(event) => onViewAgent(event.currentTarget)}
                  className="group/hero flex cursor-pointer flex-col items-center rounded-control px-3 py-1 outline-none transition-opacity duration-(--dur-hover) hover:opacity-90 focus-visible:shadow-focus"
                >
                  <BotIdenticon avatar={avatar} size="xl" mood={botMood} watching />
                  <h2 className="mt-2 text-[0.9375rem] leading-tight font-medium tracking-[-0.01em] text-fg">
                    {agent.name}
                  </h2>
                </button>
                <AgentIntro
                  purpose={agent.purpose}
                  introduce={
                    detail.turns.length === 0 && !isRunning
                      ? { kind: "ready", busy: introTask.busy, onIntroduce: startIntroduction }
                      : { kind: "hidden" }
                  }
                />
                {introTask.error !== null && (
                  <p role="alert" className="mt-2 text-label text-danger">
                    {introTask.error}
                  </p>
                )}
              </header>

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
                  renderAfterTurn={(turnId) => (
                    <>
                      <TurnAskPills turnId={turnId} />
                      <MovedRows handoffs={handoffs.afterTurn.get(turnId)} />
                    </>
                  )}
                  returnFocusId={composerId}
                  onRespondApproval={respondApproval}
                />
              </CompactingNoticeContext>
              <ContextTailDividers
                key={`tail-${thread.id}`}
                movedSince={handoffs.afterTurn.has(turns.at(-1)?.id ?? "")}
                turns={detail.turns}
                thread={thread}
                providers={providers}
                notice={compactingNotice}
              />
              <HoldEndContext value={scrollHold.holdEnd}>
                <BotLiveTail
                  crewRow={crewRow}
                  crewStopped={lastWorkerStopped(thread.id, work?.delegations ?? [])}
                  crew={crew}
                  returnFocusId={composerId}
                  onOpenWorker={(childThreadId) =>
                    void navigate({
                      to: "/threads/$threadId",
                      params: { threadId: childThreadId },
                    })
                  }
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
                  <QueuedTurnBubbles key={turns.at(-1)?.id ?? thread.id} lead {...queue.bubbles} />
                )}
              </HoldEndContext>
              <WaitingAnnouncement key={thread.id} waiting={waiting} />
            </div>
          </BareKeyProjectContext>
        </motion.div>
        <ScrollToEndButton
          visible={!isAtBottom}
          onClick={scrollToBottom}
          scrollRef={scrollRef}
          turns={detail.turns}
          unpin={unpin}
        />
      </div>

      <ComposerDock>
        <ThreadNotices
          notices={threadNotices({
            submitError,
            thread,
            turns: detail.turns,
          })}
        />
        <CaptainComposerDock thread={thread} queue={queue.bubbles}>
          {(answerPlaceholder) => (
            <VoiceNoticeStack>
              <Composer
                ref={composerRef}
                id={composerId}
                draftKey={agentDraftKey(agent.id)}
                adoptDraftKey={threadDraftKey(agent.primaryThreadId)}
                question={
                  pendingQuestion && {
                    approval: pendingQuestion,
                    onRespond: (approvalId, input) => respondApproval(thread.id, approvalId, input),
                  }
                }
                placeholder={
                  answerPlaceholder ?? `Message ${agent.name}, / for commands, @ for context`
                }
                providers={providers}
                modelSelection={thread.modelSelection}
                onModelSelectionChange={handleModelSelectionChange}
                interactionMode={thread.interactionMode}
                onInteractionModeChange={handleInteractionModeChange}
                onCompact={compacting ? undefined : handleCompact}
                onClear={clear.onClear}
                threadCommands
                filesRoot={thread.cwd}
                environment={
                  agent.kind === "orchestrator" ? undefined : (
                    <ThreadEnvironmentPill subject={{ kind: "bot", agent, thread }} />
                  )
                }
                contextUsage={contextUsage}
                compacting={compacting}
                threadCompactAtTokens={thread.compactAtTokens}
                onCompactAtChange={(tokens) =>
                  updateThread(thread.id, { compactAtTokens: tokens }).then(() => undefined)
                }
                running={isRunning}
                stoppable={waiting !== null}
                disabled={connecting}
                onSubmit={handleSubmit}
                onStop={isRunning ? handleStop : handleStopWorkers}
              />
            </VoiceNoticeStack>
          )}
        </CaptainComposerDock>
      </ComposerDock>
      <RewindDialog {...rewind.dialog} />
    </HeightStepContext>
  );
}
