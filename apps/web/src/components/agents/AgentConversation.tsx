import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { describeApiError } from "@scuttle/client-runtime";
import type {
  Agent,
  InteractionMode,
  ModelSelection,
  RuntimeMode,
  ThreadDetail,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useRef, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmitPayload,
} from "@/components/home/Composer.tsx";
import {
  CompactingBanner,
  resolveCompactingNotice,
} from "@/components/thread/CompactingBanner.tsx";
import {
  ContextBoundaryDivider,
  contextTailBoundary,
} from "@/components/thread/ContextClearedDivider.tsx";
import { useClearThread } from "@/components/thread/useClearThread.ts";
import {
  type ComposerSubmitOutcome,
  queuedInsteadOfSteerNotice,
  toSubmitOutcome,
} from "@/components/home/ComposerBottomBar.tsx";
import { HALO_ACCENT } from "@/components/backdrop/accents.ts";
import { DitherAccent } from "@/components/backdrop/DitherAccent.tsx";
import { agentDraftKey, threadDraftKey } from "@/components/home/composerDrafts.ts";
import { ThreadEnvironmentPill } from "@/components/home/ComposerEnvironmentPill.tsx";
import { estimateContextUsage } from "@/components/home/contextUsage.ts";
import { QueuedTurnsTray, useQueuedTurnsTray } from "@/components/home/QueuedTurnsTray.tsx";
import { useComposerFocusRetention } from "@/components/home/useComposerFocusRetention.ts";
import { agentComposerId } from "@/components/shell/AppShell.tsx";
import { RewindDialog, useRewindFlow } from "@/components/thread/RewindDialog.tsx";
import { ScrollToEndButton } from "@/components/thread/ScrollToEndButton.tsx";
import { ThreadNotices } from "@/components/thread/ThreadNotices.tsx";
import { threadNotices } from "@/components/thread/threadNotices.ts";
import { ThreadTurnList } from "@/components/thread/ThreadTurnList.tsx";
import { useTranscriptSelection } from "@/components/thread/useTranscriptSelection.ts";
import { EnvironmentHandoffList } from "@/components/environment/EnvironmentHandoffCard.tsx";
import { placeHandoffs } from "@/components/environment/handoffPlacement.ts";
import { VoiceNoticeStack } from "@/components/speech/VoiceNoticeStack.tsx";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { visibleConversationTurns } from "@/components/thread/conversationTurns.ts";
import { findPendingQuestion } from "@/components/thread/questionModel.ts";
import { BareKeyProjectContext } from "@/components/thread/entityScope.ts";
import { useStickToBottom } from "@/components/thread/useStickToBottom.ts";
import { useTurnJump } from "@/components/thread/useTurnJump.ts";
import { useWaitingOn, WaitingAnnouncement } from "@/components/thread/WaitingAnnouncement.tsx";
import { useCrew } from "@/components/thread/crew/useCrew.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { useThreadLive } from "@/lib/liveStore.ts";
import { useServerOnline } from "@/lib/serverLink.ts";
import { resolveAgentActivityStatus } from "@/lib/agentStatus.ts";
import { botMoodFor } from "@/lib/botMood.ts";
import { useCrewRailOpen } from "@/lib/crewRail.ts";
import { HeightStepContext, HoldEndContext } from "@/lib/useMeasuredHeight.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { type IntroduceAction } from "./AgentIntroActions.tsx";
import { InlineShow } from "./InlineMotion.tsx";
import { BotLiveTail } from "./BotLiveTail.tsx";
import { groupCrewRounds } from "./crewRounds.ts";
import { LeadIdentityContext } from "./leadIdentity.ts";
import { useCrewTail, usePlacedTurns } from "./useCrewTail.tsx";
import { useTask } from "./useTask.ts";
import { showsWelcomeHalo } from "./welcomeHalo.ts";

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
  const turns = visibleConversationTurns(detail.turns);
  const placedTurns = usePlacedTurns(turns);
  const handoffs = placeHandoffs(detail.environmentHandoffs, placedTurns);
  const waiting = useWaitingOn(thread, detail.turns);
  const live = useThreadLive(thread.id);
  const compactingNotice = resolveCompactingNotice({
    live,
    turns: detail.turns,
    manualCompacting,
  });
  const compacting = compactingNotice !== null;
  const online = useServerOnline();
  const botMood = botMoodFor({
    status: resolveAgentActivityStatus(agent, thread, work?.delegations),
    thread,
    lastTurn: detail.turns.at(-1),
    live,
    compacting,
    online,
  });
  const crewRounds = groupCrewRounds(
    placedTurns,
    (work?.delegations ?? []).filter((d) => d.parentThreadId === thread.id),
  );
  const isRunning = thread.status.kind === "running" || thread.status.kind === "needs-input";
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const railOpen = useCrewRailOpen();
  const { liveTail, turnCrewRow } = useCrewTail({
    turns,
    rounds: crewRounds,
    crew,
    railOpen,
  });
  const avatar = botAvatarFor(agent);
  const leadIdentity = {
    avatar,
    name: agent.name,
    face: <BotIdenticon avatar={avatar} size="sm" mood="waiting" />,
  };
  const composerId = agentComposerId(agent.id);
  useComposerFocusRetention(composerId, scrollRef);
  const queue = useQueuedTurnsTray({
    detail,
    running: isRunning,
    composerRef,
    onError: setSubmitError,
  });
  const rewind = useRewindFlow({ detail, composerRef });
  const pendingQuestion = findPendingQuestion(detail.turns);
  const { isAtBottom, scrollToBottom, unpin, anchoredTurnId, scrollHold, layoutStepped } =
    useStickToBottom(scrollRef, contentRef, turns, thread.id);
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
      if (payload.mode !== "queue") scrollToBottom();
      const result = await sendTurn(thread.id, {
        ...input,
        ...(payload.mode !== undefined ? { mode: payload.mode } : {}),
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
    setManualCompacting(true);
    void compactThread(thread.id)
      .catch((error: unknown) => {
        setSubmitError(describeApiError(error, "Failed to compact thread."));
      })
      .finally(() => {
        setManualCompacting(false);
      });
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

  const handleRuntimeModeChange = (runtimeMode: RuntimeMode) => {
    setSubmitError(null);
    void updateThread(thread.id, { runtimeMode }).catch((error: unknown) => {
      setSubmitError(describeApiError(error, "Could not change approvals."));
    });
  };

  const handleStop = () => {
    void interruptTurn(thread.id);
  };

  const handleStopWorkers = () => {
    void stopWorkers(thread.id);
  };

  const introduce: IntroduceAction =
    detail.turns.length === 0 && !isRunning
      ? {
          kind: "ready",
          busy: introTask.busy,
          onIntroduce: () =>
            void introTask.run(() => startAgentSetup(agent.id), "Could not start introduction."),
        }
      : { kind: "hidden" };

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
                {showsWelcomeHalo(turns) && (
                  <DitherAccent
                    accent={HALO_ACCENT}
                    className="absolute -top-6 left-1/2 -z-10 h-36 w-80 max-w-full -translate-x-1/2 opacity-80 [mask-image:radial-gradient(closest-side,#000_35%,transparent)]"
                  />
                )}
                <button
                  type="button"
                  tabIndex={0}
                  aria-label={`View ${agent.name} profile`}
                  onClick={(event) => onViewAgent(event.currentTarget)}
                  className="group/hero flex cursor-pointer flex-col items-center rounded-control px-3 py-1 outline-none transition-opacity duration-(--dur-hover) hover:opacity-90 focus-visible:shadow-focus"
                >
                  <BotIdenticon avatar={avatar} size="xl" mood={botMood} />
                  <h2 className="mt-2 text-[0.9375rem] leading-tight font-medium tracking-[-0.01em] text-fg">
                    {agent.name}
                  </h2>
                </button>
                <InlineShow when={introduce.kind === "ready"}>
                  {introduce.kind === "ready" && (
                    <div className="mt-1.5 flex items-center justify-center text-label">
                      <button
                        type="button"
                        tabIndex={0}
                        disabled={introduce.busy}
                        onClick={introduce.onIntroduce}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm text-fg-muted outline-none transition-colors hover:text-fg focus-visible:shadow-focus disabled:opacity-50"
                      >
                        {introduce.busy && (
                          <DotSpinner variant="working" label="Starting introduction" />
                        )}
                        Introduce
                      </button>
                    </div>
                  )}
                </InlineShow>
                {introTask.error !== null && (
                  <p role="alert" className="mt-2 text-label text-danger">
                    {introTask.error}
                  </p>
                )}
              </header>

              <EnvironmentHandoffList handoffs={handoffs.leading} />
              <LeadIdentityContext value={leadIdentity}>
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
                  renderAfterTurn={(turnId) => (
                    <>
                      <EnvironmentHandoffList handoffs={handoffs.afterTurn.get(turnId)} />
                      {turnCrewRow(turnId)}
                    </>
                  )}
                  returnFocusId={composerId}
                  onRespondApproval={respondApproval}
                />
              </LeadIdentityContext>
              <ContextBoundaryDivider kind={contextTailBoundary(detail.turns, thread)} />
              <HoldEndContext value={scrollHold.holdEnd}>
                <BotLiveTail
                  {...liveTail}
                  crew={crew}
                  returnFocusId={composerId}
                  onOpenWorker={(childThreadId) =>
                    void navigate({
                      to: "/threads/$threadId",
                      params: { threadId: childThreadId },
                    })
                  }
                />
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
            status: thread.status,
            turns: detail.turns,
          })}
        />
        <CompactingBanner notice={compactingNotice} />
        <VoiceNoticeStack>
          <QueuedTurnsTray {...queue.tray} />
          <Composer
            ref={composerRef}
            id={composerId}
            draftKey={agentDraftKey(agent.id)}
            adoptDraftKey={threadDraftKey(agent.primaryThreadId)}
            compact
            question={
              pendingQuestion && {
                approval: pendingQuestion,
                onRespond: (approvalId, input) => respondApproval(thread.id, approvalId, input),
              }
            }
            placeholder={`Message ${agent.name}, / for commands, @ for context`}
            providers={providers}
            modelSelection={thread.modelSelection}
            onModelSelectionChange={handleModelSelectionChange}
            interactionMode={thread.interactionMode}
            onInteractionModeChange={handleInteractionModeChange}
            runtimeMode={thread.runtimeMode}
            onRuntimeModeChange={handleRuntimeModeChange}
            onCompact={compacting ? undefined : handleCompact}
            onClear={clear.onClear}
            filesRoot={thread.cwd}
            environment={<ThreadEnvironmentPill subject={{ kind: "bot", agent, thread }} />}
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
      </ComposerDock>
      <RewindDialog {...rewind.dialog} />
    </HeightStepContext>
  );
}
