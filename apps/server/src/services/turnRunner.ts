import type { Database } from "bun:sqlite";
import type {
  ExternalMcpServer,
  ModelPerfRun,
  ProviderConfig,
  RecordMeasuredRunInput,
  Thread,
  ThreadAttachment,
  ThreadStatus,
  ThreadTurn,
  TurnStatus,
  TurnUsage,
} from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { getHarnessAdapter } from "../providers/registry.ts";
import type { ApprovalDecision, ResolvedAttachment } from "../providers/types.ts";
import type { IngestAssistantImages } from "./assistantImageIngest.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import type * as EventBus from "./EventBus.ts";
import { commitTurnContextEffects } from "./agent/agentContext.ts";
import { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { capturePostTurnCheckpoint, ensureBaselineCheckpoint } from "./threadCheckpointStore.ts";
import { readThreadById } from "./threadStore.ts";
import { recordHarnessResult } from "./turnCost.ts";
import { buildHarnessTurnInput } from "./turnRunInput.ts";
import { makeTurnRecorder } from "./turnRecorder.ts";
import {
  emitMeasuredTurnPerformance,
  ingestReplyImages,
  persistSettledTurn,
  refreshThreadTitleOnSettle,
} from "./turnRunnerHelpers.ts";

export interface ActiveRun {
  readonly turnId: TurnId;
  readonly controller: AbortController;
  readonly donePromise: Promise<void>;
  superseded?: boolean;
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
  readonly liveTurnBuffer?: LiveTurnBuffer;
  readonly checkpointService?: CheckpointService.CheckpointService["Service"];
  readonly recordPerformance?: (input: RecordMeasuredRunInput) => Promise<ModelPerfRun | null>;
  readonly ingestImages?: IngestAssistantImages;
  readonly onTurnSettled?: (threadId: ThreadId, status: TurnStatus) => void;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly onProjectActivity: (thread: Thread, summary: string) => void;
  readonly isDisposed?: () => boolean;
}

export interface TurnLaunchOptions {
  readonly freshSessionPrompt?: string;
  readonly systemPromptAppend?: string;
  readonly freshSystemPromptAppend?: string;
  readonly attachments?: ReadonlyArray<ThreadAttachment>;
  readonly resolvedAttachments?: ReadonlyArray<ResolvedAttachment>;
  readonly mcpServer?: {
    readonly url: string;
    readonly authorizationHeader: string;
    readonly threadId: string;
  };
  readonly externalMcpServers?: ReadonlyArray<ExternalMcpServer>;
  readonly agentId?: string;
  readonly pendingContextHash?: string;
  readonly pendingNotifiedDelegationIds?: ReadonlyArray<string>;
  readonly pendingAccessedMemoryIds?: ReadonlyArray<string>;
  readonly waitBeforeStart?: Promise<void>;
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
  const liveTurnBuffer = deps.liveTurnBuffer ?? new LiveTurnBuffer(db);
  const turnEpoch = turn.sessionEpoch ?? thread.sessionEpoch ?? 0;
  const controller = new AbortController();
  const done = Promise.withResolvers<void>();
  const activeRun: ActiveRun = { turnId: turn.id, controller, donePromise: done.promise };
  activeRuns.set(thread.id, activeRun);

  const startedMs = Date.parse(turn.startedAt);
  const recorder = makeTurnRecorder({
    db,
    eventBus,
    liveTurnBuffer,
    pendingApprovals,
    updateThreadStatus,
    thread,
    turn,
    turnEpoch,
    run: activeRun,
    isClosed,
  });

  const releaseRun = () => {
    if (activeRuns.get(thread.id)?.turnId === turn.id) activeRuns.delete(thread.id);
    for (const [approvalId, entry] of pendingApprovals.entries()) {
      if (entry.turnId === turn.id) pendingApprovals.delete(approvalId);
    }
  };

  const settleTurn = async (outcome: {
    readonly status: TurnStatus;
    readonly finalMessage: string;
    readonly costUsd?: number;
    readonly usage?: TurnUsage;
    readonly perfUsage?: TurnUsage;
    readonly firstTokenMs?: number;
    readonly errorMessage?: string;
    readonly commitEffects: boolean;
  }) => {
    if (isClosed()) return;
    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.parse(completedAt) - startedMs);
    recorder.closeActivities(completedAt, outcome.status === "failed" ? "failed" : "completed");
    const finalMessage = await ingestReplyImages(deps, thread, turn.id, outcome.finalMessage);
    if (isClosed()) return;
    const settledTurn = persistSettledTurn(db, turnEpoch, turn, {
      ...outcome,
      finalMessage,
      thinkingText: recorder.output().thinkingText,
      completedAt,
      durationMs,
    });
    liveTurnBuffer.delete(turn.id);
    if (outcome.commitEffects) {
      commitTurnContextEffects({
        db,
        eventBus,
        threadId: thread.id,
        sessionEpoch: turnEpoch,
        completedAt,
        turnStartedAt: turn.startedAt,
        ...(launchOptions?.pendingContextHash !== undefined
          ? { pendingContextHash: launchOptions.pendingContextHash }
          : {}),
        ...(launchOptions?.pendingNotifiedDelegationIds !== undefined
          ? { pendingNotifiedDelegationIds: launchOptions.pendingNotifiedDelegationIds }
          : {}),
        ...(launchOptions?.pendingAccessedMemoryIds !== undefined
          ? { pendingAccessedMemoryIds: launchOptions.pendingAccessedMemoryIds }
          : {}),
      });
      if (turn.origin !== "bounce") refreshThreadTitleOnSettle(db, eventBus, thread.id);
      if (deps.checkpointService) {
        await capturePostTurnCheckpoint({
          db,
          eventBus,
          checkpointService: deps.checkpointService,
          thread,
          turnId: turn.id,
        });
      }
    }
    await emitMeasuredTurnPerformance({
      recordPerformance: deps.recordPerformance,
      eventBus,
      isClosed,
      thread,
      turnId: turn.id,
      durationMs,
      metrics: outcome,
      fallbackFirstTokenMs: recorder.output().firstTokenMs,
    });
    const ownsThread = !activeRun.superseded && activeRuns.get(thread.id)?.turnId === turn.id;
    releaseRun();
    if (ownsThread) {
      updateThreadStatus(
        thread.id,
        outcome.status === "failed"
          ? { kind: "error", message: outcome.errorMessage ?? "Turn failed" }
          : { kind: "idle" },
      );
    }
    eventBus.publishSync({ kind: "turn.upserted", turn: settledTurn });
    if (ownsThread && outcome.status !== "failed") {
      if (outcome.status === "completed" && turn.origin !== "bounce") {
        onProjectActivity(thread, finalMessage.trim() || turn.userMessage);
      }
      deps.onTurnSettled?.(thread.id, outcome.status);
    }
  };

  const adapter = getHarnessAdapter(thread.modelSelection.providerKind);
  void Promise.resolve()
    .then(async () => {
      if (launchOptions?.waitBeforeStart) await launchOptions.waitBeforeStart;
      if (deps.checkpointService && !controller.signal.aborted && !isClosed()) {
        await ensureBaselineCheckpoint({
          db,
          eventBus,
          checkpointService: deps.checkpointService,
          thread,
        });
      }
      if (controller.signal.aborted) return { interrupted: true };
      const latest = readThreadById(db, thread.id);
      return adapter.runTurn({
        ...buildHarnessTurnInput({
          thread,
          providerConfig,
          prompt: fullPrompt,
          providerSessionId: (latest ?? thread).providerSessionId,
          extraEnv,
          launchOptions,
        }),
        signal: controller.signal,
        emit: recorder.handleEvent,
      });
    })
    .then((result) => {
      const isInterrupted = Boolean(result.interrupted || controller.signal.aborted);
      const { assistantText, latestUsage } = recorder.output();
      const settledUsage = result.usage ?? latestUsage;
      const costUsd = recordHarnessResult(db, thread.id, turn.id, result);
      return settleTurn({
        status: isInterrupted ? "interrupted" : "completed",
        finalMessage:
          assistantText.length > 0 ? assistantText : (result.finalText ?? assistantText),
        ...(costUsd !== undefined ? { costUsd } : {}),
        ...(settledUsage !== undefined ? { usage: settledUsage } : {}),
        ...(result.turnTotals !== undefined ? { perfUsage: result.turnTotals } : {}),
        ...(result.firstTokenMs !== undefined ? { firstTokenMs: result.firstTokenMs } : {}),
        commitEffects: !isInterrupted,
      });
    })
    .catch((error: unknown) => {
      const isAborted = controller.signal.aborted;
      const { assistantText, latestUsage } = recorder.output();
      return settleTurn({
        status: isAborted ? "interrupted" : "failed",
        finalMessage: assistantText,
        ...(latestUsage ? { usage: latestUsage } : {}),
        ...(isAborted
          ? {}
          : { errorMessage: error instanceof Error ? error.message : String(error) }),
        commitEffects: false,
      });
    })
    .finally(() => {
      releaseRun();
      liveTurnBuffer.delete(turn.id);
      done.resolve();
    });
};
