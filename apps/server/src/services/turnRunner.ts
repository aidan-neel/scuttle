import type { Database } from "bun:sqlite";
import type {
  ProviderConfig,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnOrigin,
  TurnStatus,
  TurnUsage,
} from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import { retryWhileBusy } from "../persistence/sqliteBusy.ts";
import { ABORTED_RUN_WAIT_MS } from "../providers/processTermination.ts";
import { getHarnessAdapter, runHarnessTurn } from "../providers/registry.ts";
import { hydrateShellPath } from "../providers/shellPath.ts";
import type { ApprovalDecision, HarnessTurnInput, HarnessTurnResult } from "../providers/types.ts";
import type { IngestAssistantImages } from "./assistantImageIngest.ts";
import { queueCheckpointWork, waitForCheckpointWork } from "./checkpointQueue.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import type * as EventBus from "./EventBus.ts";
import { readActiveDelegationByChildThread } from "./agent/agentWorkStore.ts";
import {
  commitAcceptedPromptEffects,
  persistTurnContextEffects,
  type PendingContextEffects,
} from "./agent/turnContextEffects.ts";
import type { LiveTracker } from "./live/liveTracker.ts";
import type { RunGovernor } from "./governance/runGovernor.ts";
import { LiveActivityBuffer } from "./liveActivityBuffer.ts";
import { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { noteQuotaFailure } from "./quotaFailures.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { settledThreadStatus } from "./openQuestions.ts";
import { dismissPendingApprovalsForTurn } from "./threadApprovals.ts";
import { capturePostTurnCheckpoint, capturePreTurnSnapshot } from "./threadCheckpointStore.ts";
import { type PreTurnBudget, withContextBreakdown } from "./contextBudgetTelemetry.ts";
import { endSessionProcesses } from "./sessionProcesses.ts";
import { readThreadById } from "./threadStore.ts";
import {
  estimateTurnCost,
  settleUsage,
  recordHarnessResult,
  recordTurnPerformance,
} from "./turnCost.ts";
import { buildHarnessTurnInput } from "./turnRunInput.ts";
import { makeTurnRecorder } from "./turnRecorder.ts";
import {
  ingestReplyImages,
  persistFirstUserTurnTitle,
  persistSettledTurn,
  turnActivitySummary,
} from "./turnRunnerHelpers.ts";
import { settledReply, type ToolSpeech } from "./turnThoughts.ts";
import { showsModelWork } from "./turnModelWork.ts";
import { runWithTurnTimeout, type TurnTimeoutError } from "./turnTimeout.ts";

const SETTLE_RETRY = { attempts: 6, delayMs: 1_000 };

export interface ActiveRun {
  readonly turnId: TurnId;
  readonly origin: TurnOrigin;
  readonly controller: AbortController;
  readonly donePromise: Promise<void>;
  readonly startedWith?: Thread;
  readonly overlayTurn?: LiveTurnBuffer["overlayTurn"];
  steer?: ((prompt: string) => Promise<boolean>) | undefined;
  steering?: Promise<ThreadTurn | undefined> | undefined;
  superseded?: boolean;
  settling?: boolean;
  /** Why a run cap stopped this turn. */
  parked?: string;
  /** Set on a lead's turn, whose normal text stays private. False once the turn is over. */
  say?: (message: string) => boolean;
}

export interface PendingApprovalResolver {
  readonly threadId: ThreadId;
  readonly turnId: TurnId;
  readonly resolve: (decision: ApprovalDecision) => void;
}

export interface TurnRunnerDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly activeRuns: Map<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly governor?: Pick<RunGovernor, "admitTurn" | "checkSpend">;
  readonly liveTurnBuffer?: LiveTurnBuffer;
  readonly liveActivityBuffer?: LiveActivityBuffer;
  readonly recordLiveOutput?: LiveTracker["recordOutput"];
  readonly checkpointService?: CheckpointService.CheckpointService["Service"];
  readonly ingestImages?: IngestAssistantImages;
  readonly onTurnSettled?: (threadId: ThreadId, status: TurnStatus) => void;
  readonly onTurnFailed?: (threadId: ThreadId, turn: ThreadTurn) => void;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly onProjectActivity: (thread: Thread, summary: string) => void;
  readonly workerContext?: () => string;
  readonly maxTurnMs: number | null;
  readonly dataDir?: string | undefined;
  readonly isDisposed?: () => boolean;
}

export interface TurnLaunchOptions extends Pick<
  HarnessTurnInput,
  | "freshSessionPrompt"
  | "systemPromptAppend"
  | "resolvedAttachments"
  | "mcpServer"
  | "externalMcpServers"
> {
  readonly pendingEffects?: PendingContextEffects | undefined;
  readonly contextBudget?: PreTurnBudget | undefined;
  readonly waitBeforeStart?: Promise<void> | undefined;
  readonly speech?: ToolSpeech | undefined;
}

export const launchTurnExecution = (
  deps: TurnRunnerDeps,
  thread: Thread,
  turn: ThreadTurn,
  fullPrompt: string,
  providerConfig: ProviderConfig,
  extraEnv?: Readonly<Record<string, string>>,
  launchOptions?: TurnLaunchOptions,
): void => {
  const {
    db,
    eventBus,
    activeRuns,
    pendingApprovals,
    updateThreadStatus,
    onProjectActivity,
    isDisposed,
  } = deps;
  const isClosed = () => isDisposed?.() === true;
  const speech = launchOptions?.speech;
  const liveTurnBuffer = deps.liveTurnBuffer ?? new LiveTurnBuffer(db);
  const liveActivityBuffer = deps.liveActivityBuffer ?? new LiveActivityBuffer(db);
  const turnEpoch = turn.sessionEpoch ?? thread.sessionEpoch ?? 0;
  const controller = new AbortController();
  const done = Promise.withResolvers<void>();
  const activeRun: ActiveRun = {
    turnId: turn.id,
    origin: turn.origin ?? "user",
    controller,
    donePromise: done.promise,
    startedWith: thread,
    overlayTurn: (current) => liveTurnBuffer.overlayTurn(current),
  };
  activeRuns.set(thread.id, activeRun);
  logRuntimeEvent({ event: "turn.started", threadId: thread.id, turnId: turn.id });

  const startedMs = Date.parse(turn.startedAt);
  let timeout: TurnTimeoutError | undefined;
  let preTurnCommitOid: string | null = null;
  const recorder = makeTurnRecorder({
    db,
    eventBus,
    liveTurnBuffer,
    liveActivityBuffer,
    recordLiveOutput: deps.recordLiveOutput,
    pendingApprovals,
    updateThreadStatus,
    thread,
    turn,
    turnEpoch,
    run: activeRun,
    contextBudget: launchOptions?.contextBudget,
    speaksThroughTools: speech !== undefined,
    onUsageSaved: () => deps.governor?.checkSpend(thread.id),
    isClosed: () => activeRun.settling === true || isClosed(),
  });
  if (speech !== undefined) activeRun.say = recorder.say;

  let promptAccepted = false;
  const acceptPrompt = () => {
    if (promptAccepted || isClosed() || !launchOptions?.pendingEffects) return;
    promptAccepted = true;
    commitAcceptedPromptEffects(db, launchOptions.pendingEffects);
  };

  const forgetTurnApprovals = () => {
    for (const [approvalId, entry] of pendingApprovals.entries()) {
      if (entry.turnId === turn.id) pendingApprovals.delete(approvalId);
    }
  };

  const releaseRun = () => {
    if (activeRuns.get(thread.id)?.turnId === turn.id) activeRuns.delete(thread.id);
    if (isClosed()) {
      forgetTurnApprovals();
      return;
    }
    try {
      dismissPendingApprovalsForTurn(db, eventBus, pendingApprovals, turn.id);
    } catch {
      // Shutdown may close SQLite before the run's finalizer; drop the in-memory resolvers only.
      forgetTurnApprovals();
    }
  };

  const finishReason = (status: Exclude<TurnStatus, "running">) => {
    if (status === "completed") return "completed";
    if (status === "failed") return timeout ? "time_limit" : "turn_error";
    if (activeRun.superseded) return "superseded";
    if (activeRun.parked !== undefined) return "run_limit";
    return controller.signal.aborted ? "aborted" : "provider_interrupted";
  };

  const queuePostTurnCheckpoint = () => {
    const { checkpointService } = deps;
    if (!checkpointService) return undefined;

    return queueCheckpointWork({ cwd: thread.cwd, threadId: thread.id }, () =>
      capturePostTurnCheckpoint({
        db,
        eventBus,
        checkpointService,
        thread,
        turnId: turn.id,
        preTurnCommitOid,
      }),
    );
  };

  const settleTurn = async (outcome: {
    readonly status: Exclude<TurnStatus, "running">;
    readonly finalMessage: string;
    readonly usage?: TurnUsage | undefined;
    readonly result?: HarnessTurnResult;
    readonly errorMessage?: string | undefined;
    readonly commitEffects: boolean;
  }) => {
    if (isClosed()) return;
    activeRun.settling = true;
    if (activeRun.steering) await activeRun.steering.catch(() => undefined);
    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.parse(completedAt) - startedMs);
    const { result } = outcome;
    const { finalMessage, report } = await ingestReplyImages(
      deps,
      thread,
      turn.id,
      outcome.finalMessage,
      result?.finalText,
    );
    if (isClosed()) return;
    dismissPendingApprovalsForTurn(db, eventBus, pendingApprovals, turn.id, {
      openQuestions: finishReason(outcome.status) === "aborted",
    });

    // Readers prefer the final report over the reply, and a lead's final text is a private note.
    const trimmedReport = speech ? undefined : (report ?? result?.finalText)?.trim();
    const finalReport =
      trimmedReport !== undefined && trimmedReport.length > 0 ? trimmedReport : undefined;
    const { assistantText, thinkingText, noteChars, turnTotals, firstTokenMs, toolChars } =
      recorder.output();
    const budgetedUsage = withContextBreakdown(
      outcome.usage,
      launchOptions?.contextBudget,
      assistantText.length + thinkingText.length + noteChars,
      toolChars,
    );
    const { billedUsage, usageSource, finalizedUsage } = settleUsage(
      providerConfig.kind,
      outcome.status === "interrupted",
      result?.turnTotals ?? turnTotals,
      budgetedUsage,
      assistantText.length + noteChars,
    );
    const { model, providerId, effort } = turn.modelSelection;
    const batch = recorder.prepareSettlement(
      completedAt,
      outcome.status === "failed" ? "failed" : "completed",
    );
    const stillOwnsThread = () =>
      !activeRun.superseded && activeRuns.get(thread.id)?.turnId === turn.id;
    const settledStatus = settledThreadStatus(db, thread.id, outcome);

    const { settledTurn, performance, events, notifiedDelegations, updatedThread } =
      await retryWhileBusy(
        db.transaction(() => {
          const ownsThread = stillOwnsThread();
          const events = recorder.applySettlement(batch);
          const reportedCost = recordHarnessResult(
            db,
            thread.id,
            turn.id,
            {
              ...result,
              ...omitUndefined({
                finalText: report,
                turnTotals: billedUsage,
              }),
              usageSource,
            },
            // The outcome row writes the final report in its single UPDATE.
            { writeFinalReport: false },
          );
          const costUsd =
            reportedCost ??
            (outcome.status === "completed" ? undefined : estimateTurnCost(model, billedUsage));
          const settledTurn = persistSettledTurn(db, turnEpoch, turn, {
            ...outcome,
            usage: ownsThread ? budgetedUsage : undefined,
            finalizedUsage,
            costUsd,
            finalMessage,
            thinkingText,
            finalReport,
            completedAt,
            durationMs,
            nextStatus: ownsThread ? settledStatus : undefined,
          });

          const performance = recordTurnPerformance(
            db,
            {
              providerId,
              model,
              threadId: thread.id,
              turnId: turn.id,
              durationMs,
              ...omitUndefined({
                effort,
                firstTokenMs: result?.firstTokenMs ?? firstTokenMs,
                costUsd: outcome.status === "completed" ? costUsd : (settledTurn.costUsd ?? 0),
              }),
            },
            billedUsage,
            completedAt,
          );

          let notifiedDelegations: ReturnType<typeof persistTurnContextEffects> = [];
          let retitled: Thread | null = null;
          if (outcome.commitEffects && ownsThread) {
            if (!promptAccepted && launchOptions?.pendingEffects) {
              commitAcceptedPromptEffects(db, launchOptions.pendingEffects);
            }
            if (launchOptions?.pendingEffects) {
              notifiedDelegations = persistTurnContextEffects({
                db,
                threadId: thread.id,
                sessionEpoch: turnEpoch,
                completedAt,
                effects: launchOptions.pendingEffects,
              });
            }
            if (activeRun.origin === "user") {
              retitled = persistFirstUserTurnTitle(db, thread.id, thread.title);
            }
          }

          const updatedThread = retitled ?? (ownsThread ? readThreadById(db, thread.id) : null);
          return { settledTurn, performance, events, notifiedDelegations, updatedThread };
        }),
        SETTLE_RETRY,
      );
    const checkpoint = outcome.commitEffects ? queuePostTurnCheckpoint() : undefined;
    if (outcome.commitEffects && launchOptions?.pendingEffects) promptAccepted = true;
    recorder.commitSettlement(batch);
    for (const event of [...events, ...batch.events]) eventBus.publishSync(event);
    for (const delegation of notifiedDelegations) {
      eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
    }
    liveTurnBuffer.delete(turn.id);
    logRuntimeEvent({
      event: "turn.finished",
      threadId: thread.id,
      turnId: turn.id,
      status: outcome.status,
      reason: finishReason(outcome.status),
      durationMs,
    });

    if (performance && !isClosed())
      eventBus.publishSync({ kind: "perf.recorded", run: performance });

    const ownsThread = stillOwnsThread();
    releaseRun();
    if (ownsThread && updatedThread && !isClosed()) {
      eventBus.publishSync({ kind: "thread.upserted", thread: updatedThread });
    }
    eventBus.publishSync({ kind: "turn.upserted", turn: settledTurn });
    if (ownsThread && outcome.status !== "failed") {
      if (outcome.status === "completed" && turn.origin !== "bounce") {
        const summary = turnActivitySummary(turn, finalMessage);
        if (summary.length > 0) onProjectActivity(thread, summary);
      }
      deps.onTurnSettled?.(thread.id, outcome.status);
    }
    if (ownsThread && outcome.status === "failed") deps.onTurnFailed?.(thread.id, settledTurn);
    await checkpoint;
  };

  const adapter = getHarnessAdapter(thread.modelSelection.providerKind);
  const runAdapter = async (): Promise<HarnessTurnResult> => {
    if (launchOptions?.waitBeforeStart) await launchOptions.waitBeforeStart;
    await endSessionProcesses(db, thread.id);
    if (deps.checkpointService && !controller.signal.aborted && !isClosed()) {
      await waitForCheckpointWork({ cwd: thread.cwd, threadId: thread.id });
      preTurnCommitOid = await capturePreTurnSnapshot({
        db,
        eventBus,
        checkpointService: deps.checkpointService,
        thread,
      });
    }
    if (controller.signal.aborted) return { interrupted: true };
    await hydrateShellPath();
    if (controller.signal.aborted) return { interrupted: true };
    const activeThread = readThreadById(db, thread.id) ?? thread;
    return runHarnessTurn(adapter, {
      ...buildHarnessTurnInput({
        db,
        thread: { ...activeThread, modelSelection: turn.modelSelection },
        providerConfig,
        prompt:
          activeThread.providerSessionId === thread.providerSessionId
            ? fullPrompt
            : (launchOptions?.freshSessionPrompt ?? fullPrompt),
        providerSessionId: activeThread.providerSessionId,
        extraEnv,
        dataDir: deps.dataDir,
        launchOptions,
      }),
      signal: controller.signal,
      onSteerReady: (send) => {
        activeRun.steer = send;
      },
      emit: (event) => {
        if (!controller.signal.aborted && showsModelWork(event)) acceptPrompt();
        recorder.handleEvent(event);
      },
    });
  };
  // Time spent on a person's answer, or on a parent's, is not the turn's own work.
  const isWaiting = () =>
    isClosed() ||
    [...pendingApprovals.values()].some((pending) => pending.turnId === turn.id) ||
    readActiveDelegationByChildThread(db, thread.id)?.status === "waiting_parent";

  void Promise.resolve()
    .then(() =>
      runWithTurnTimeout({
        limitMs: deps.maxTurnMs,
        stopWaitMs: Math.min(ABORTED_RUN_WAIT_MS, deps.maxTurnMs ?? ABORTED_RUN_WAIT_MS),
        isWaiting,
        stop: (error) => {
          if (!controller.signal.aborted) timeout = error;
          controller.abort();
        },
        run: runAdapter,
      }),
    )
    .then((result) => {
      const isInterrupted = Boolean(result.interrupted || controller.signal.aborted);
      const output = recorder.output();
      const settledUsage = result.usage ?? output.latestUsage;
      const completedStatus = isInterrupted ? "interrupted" : "completed";
      return settleTurn({
        status: timeout ? "failed" : completedStatus,
        errorMessage: timeout?.message ?? activeRun.parked,
        finalMessage: settledReply(output, result.finalText, speech, isInterrupted),
        result,
        usage: settledUsage,
        commitEffects: !isInterrupted,
      });
    })
    .catch((error: unknown) => {
      const isInterrupted = controller.signal.aborted && timeout === undefined;
      const cause = timeout ?? error;
      noteQuotaFailure(db, turn.id, cause);
      const { assistantText, latestUsage } = recorder.output();
      return settleTurn({
        status: isInterrupted ? "interrupted" : "failed",
        errorMessage: isInterrupted
          ? activeRun.parked
          : cause instanceof Error
            ? cause.message
            : String(cause),
        finalMessage: assistantText,
        usage: latestUsage,
        commitEffects: false,
      });
    })
    .finally(() => {
      releaseRun();
      liveTurnBuffer.delete(turn.id);
      try {
        liveActivityBuffer.flushTurn(turn.id);
      } catch {
        // Settlement already persisted every activity; a closed database needs no further writes.
      }
      done.resolve();
    });
};
