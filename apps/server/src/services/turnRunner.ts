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
import { ABORTED_RUN_WAIT_MS } from "../providers/processTermination.ts";
import { getHarnessAdapter } from "../providers/registry.ts";
import type {
  ApprovalDecision,
  HarnessTurnResult,
  ResolvedAttachment,
} from "../providers/types.ts";
import type { IngestAssistantImages } from "./assistantImageIngest.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import type * as EventBus from "./EventBus.ts";
import { readActiveDelegationByChildThread } from "./agent/agentWorkStore.ts";
import {
  commitTurnContextEffects,
  type PendingContextEffects,
} from "./agent/turnContextEffects.ts";
import { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { capturePostTurnCheckpoint, ensureBaselineCheckpoint } from "./threadCheckpointStore.ts";
import { readThreadById } from "./threadStore.ts";
import { recordEstimatedCost, recordHarnessResult } from "./turnCost.ts";
import { buildHarnessTurnInput } from "./turnRunInput.ts";
import { makeTurnRecorder } from "./turnRecorder.ts";
import {
  emitMeasuredTurnPerformance,
  ingestReplyImages,
  persistSettledTurn,
  refreshThreadTitleOnSettle,
} from "./turnRunnerHelpers.ts";
import { runWithTurnTimeout, type TurnTimeoutError } from "./turnTimeout.ts";

export interface ActiveRun {
  readonly turnId: TurnId;
  readonly controller: AbortController;
  readonly donePromise: Promise<void>;
  superseded?: boolean;
  /** Set once the provider accepts messages mid-turn. Resolves false when it could not deliver. */
  steer?: (prompt: string) => Promise<boolean>;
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
  readonly maxTurnMs: number | null;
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
  readonly pendingEffects?: PendingContextEffects;
  readonly waitBeforeStart?: Promise<void>;
}

const recordSteer = (recorder: ReturnType<typeof makeTurnRecorder>, prompt: string) => {
  const key = `steer-${crypto.randomUUID()}`;
  recorder.handleEvent({
    kind: "activity.started",
    key,
    activityKind: "tool",
    label: "Steered mid-turn",
    activeLabel: "Steering",
    detail: prompt,
  });
  recorder.handleEvent({ kind: "activity.updated", key, status: "completed" });
};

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
  let timeout: TurnTimeoutError | undefined;
  let settling = false;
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
    isClosed: () => settling || isClosed(),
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
    settling = true;
    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.parse(completedAt) - startedMs);
    recorder.closeActivities(completedAt, outcome.status === "failed" ? "failed" : "completed");
    const finalMessage = await ingestReplyImages(deps, thread, turn.id, outcome.finalMessage);
    if (isClosed()) return;
    const costUsd =
      outcome.costUsd ??
      (outcome.status === "completed"
        ? undefined
        : recordEstimatedCost(db, thread.id, {
            model: turn.modelSelection.model,
            usage: outcome.perfUsage ?? recorder.output().turnTotals ?? outcome.usage,
            providerSessionId: readThreadById(db, thread.id)?.providerSessionId,
          }));
    const settledTurn = persistSettledTurn(db, turnEpoch, turn, {
      ...outcome,
      ...(costUsd !== undefined ? { costUsd } : {}),
      finalMessage,
      thinkingText: recorder.output().thinkingText,
      completedAt,
      durationMs,
    });
    liveTurnBuffer.delete(turn.id);
    if (outcome.commitEffects) {
      if (launchOptions?.pendingEffects)
        commitTurnContextEffects({
          db,
          eventBus,
          threadId: thread.id,
          sessionEpoch: turnEpoch,
          completedAt,
          effects: launchOptions.pendingEffects,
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
  const runAdapter = async (): Promise<HarnessTurnResult> => {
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
      registerSteer: (handler) => {
        activeRun.steer = async (prompt) => {
          const delivered = await handler({ prompt });
          if (delivered) recordSteer(recorder, prompt);
          return delivered;
        };
      },
      signal: controller.signal,
      emit: recorder.handleEvent,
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
        stopWaitMs: ABORTED_RUN_WAIT_MS,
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
      const { assistantText, latestUsage } = recorder.output();
      const settledUsage = result.usage ?? latestUsage;
      const costUsd = recordHarnessResult(db, thread.id, turn.id, result);
      return settleTurn({
        ...(timeout
          ? { status: "failed", errorMessage: timeout.message }
          : { status: isInterrupted ? "interrupted" : "completed" }),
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
      const isInterrupted = controller.signal.aborted && timeout === undefined;
      const cause = timeout ?? error;
      const { assistantText, latestUsage } = recorder.output();
      return settleTurn({
        status: isInterrupted ? "interrupted" : "failed",
        finalMessage: assistantText,
        ...(latestUsage ? { usage: latestUsage } : {}),
        ...(isInterrupted
          ? {}
          : { errorMessage: cause instanceof Error ? cause.message : String(cause) }),
        commitEffects: false,
      });
    })
    .finally(() => {
      releaseRun();
      liveTurnBuffer.delete(turn.id);
      done.resolve();
    });
};
