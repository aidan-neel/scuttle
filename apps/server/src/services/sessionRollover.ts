import type { Database } from "bun:sqlite";
import type {
  Agent,
  CompactThreadInput,
  CompactThreadResult,
  CompactionReason,
  CompactionStage,
  ModelSelection,
  ProviderConfig,
  Thread,
  ThreadTurn,
  TurnStatus,
} from "@scuttle/contracts";
import { ActivityId, type ProviderId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import { agentBridgeEnv } from "../auth/serverToken.ts";
import { checkAntigravityOrchestrationPolicy } from "../providers/antigravityPolicy.ts";
import { runOneShotTurn } from "../providers/oneShotTurn.ts";
import { getHarnessAdapter } from "../providers/registry.ts";
import type { HarnessAdapter, HarnessTurnInput } from "../providers/types.ts";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import { truncate } from "./agent/agentText.ts";
import {
  buildEpochTranscript,
  buildSummarizerPrompt,
  parseSemanticHandoff,
  resolveSummarizerModel,
  transcriptBudget,
} from "./agent/handoffSummarizer.ts";
import { consolidateDuplicateMemories } from "./agent/memoryConsolidation.ts";
import { buildMemoryFlushPrompt } from "./agent/memoryFlush.ts";
import { buildLiveStateSections, formatHandoffHeader, singleLine } from "./compactionSections.ts";
import { buildCompactionSummary, MAX_SUMMARY_CHARS } from "./compactionSummary.ts";
import { controllerProviderKind, targetProviderKind } from "./antigravityOrchestration.ts";
import type * as EventBus from "./EventBus.ts";
import { trackSessionProcess } from "./sessionProcesses.ts";
import { decideAutoRollover, decideOverflowRecovery } from "./sessionRolloverPolicy.ts";
import { activeSkillsRoot } from "./skillSettings.ts";
import { rolloverThreadSession } from "./threadCompaction.ts";
import {
  hasCompletedTurnInEpoch,
  readSessionModelSelection,
  readThreadById,
  readTurnsForThread,
} from "./threadStore.ts";
import { readTurnById } from "./turnQueries.ts";
import { insertActivityRow } from "./turnRunnerHelpers.ts";

export const FLUSH_TIMEOUT_MS = 90_000;
export const SUMMARY_TIMEOUT_MS = 75_000;

type RolloverReason = CompactionReason;

const OVERFLOW_NOTICE =
  "The context window overflowed, so Scuttle compacted the session and retried this message.";

export interface SessionRolloverDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly getProviderConfig: (id: ProviderId) => Promise<ProviderConfig | undefined>;
  readonly mcpServerFor: (claims: {
    readonly threadId: string;
    readonly projectId: string;
    readonly agentId: string;
    readonly agentKind: Agent["kind"];
    readonly providerId: string;
  }) => HarnessTurnInput["mcpServer"];
  readonly apiBaseUrl: () => string;
  readonly authToken: string;
  readonly skillsRoot?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly isDisposed: () => boolean;
  readonly adapterFor?: (kind: ProviderConfig["kind"]) => HarnessAdapter;
}

export type SessionRollovers = ReturnType<typeof makeSessionRollovers>;

/**
 * Resets a thread's session. A Bot first gets a silent turn to save what it knows and a handoff
 * written by its fast model; every thread then rolls to a new epoch. Each step falls back on
 * failure.
 */
export const makeSessionRollovers = (deps: SessionRolloverDeps) => {
  const { db, eventBus } = deps;
  const adapterFor = deps.adapterFor ?? getHarnessAdapter;
  const running = new Map<string, { readonly done: Promise<unknown>; readonly stop: () => void }>();

  const log = (message: string) => Effect.runFork(Effect.logInfo(message));

  const enabledProvider = async (selection: ModelSelection) => {
    const config = await deps.getProviderConfig(selection.providerId);
    return config?.enabled ? config : undefined;
  };

  const summarizerProvider = async (thread: Thread, selection: ModelSelection) => {
    const blocked = checkAntigravityOrchestrationPolicy({
      callerProviderKind: controllerProviderKind(db, thread.modelSelection),
      targetProviderKind: targetProviderKind(db, selection),
      actionLabel: "summarizing a thread",
    });
    return blocked === null ? enabledProvider(selection) : undefined;
  };

  const flushMemories = async (
    thread: Thread,
    agent: Agent,
    reason: "manual" | "budget",
    signal: AbortSignal,
  ) => {
    const sessionId = thread.providerSessionId;
    if (!sessionId || !hasCompletedTurnInEpoch(db, thread.id, thread.sessionEpoch ?? 0)) return;
    const selection = readSessionModelSelection(db, thread);
    if (!selection) return;
    const config = await enabledProvider(selection);
    if (!config) return;
    const mcpServer = deps.mcpServerFor({
      threadId: thread.id,
      projectId: thread.projectId,
      agentId: agent.id,
      agentKind: agent.kind,
      providerId: config.id,
    });
    const outcome = await runOneShotTurn({
      adapter: adapterFor(config.kind),
      turn: {
        config,
        cwd: thread.cwd,
        prompt: buildMemoryFlushPrompt(reason),
        model: selection.model,
        ...(selection.effort ? { effort: selection.effort } : {}),
        runtimeMode: thread.runtimeMode,
        interactionMode: "default",
        dataDir: deps.dataDir,
        providerSessionId: sessionId,
        onProviderStarted: trackSessionProcess(db, thread.id),
        extraEnv: {
          ...agentBridgeEnv(deps.apiBaseUrl(), deps.authToken),
          SCUTTLE_AGENT_ID: agent.id,
          // Scuttle is about to replace this session immediately after the flush turn.
          DISABLE_AUTO_COMPACT: "1",
          ...omitUndefined({ SCUTTLE_SKILLS_DIR: activeSkillsRoot(db, deps.skillsRoot) }),
        },
        ...(mcpServer ? { mcpServer } : {}),
      },
      timeoutMs: FLUSH_TIMEOUT_MS,
      signal,
    });
    if (outcome.kind === "failed")
      log(`Skipped the memory flush on ${thread.id}: ${outcome.reason}`);
  };

  const semanticSummary = async (
    thread: Thread,
    agent: Agent,
    focus: string | undefined,
    signal: AbortSignal,
  ): Promise<string | undefined> => {
    const epoch = thread.sessionEpoch ?? 0;
    const allTurns = readTurnsForThread(db, thread);
    const turns = allTurns.filter((t) => (t.sessionEpoch ?? 0) === epoch && t.origin !== "bounce");
    const selection = turns.length > 0 ? resolveSummarizerModel(db, agent) : undefined;
    const config = selection ? await summarizerProvider(thread, selection) : undefined;
    if (!selection || !config) return undefined;
    const draft = buildCompactionSummary({
      db,
      thread,
      turns: allTurns,
      ...(focus ? { focus } : {}),
    });
    const outcome = await runOneShotTurn({
      adapter: adapterFor(config.kind),
      turn: {
        config,
        cwd: thread.cwd,
        prompt: buildSummarizerPrompt({
          thread,
          draft,
          transcript: buildEpochTranscript(turns, transcriptBudget(config.kind, thread, draft)),
          ...(focus ? { focus } : {}),
        }),
        model: selection.model,
        ...(selection.effort ? { effort: selection.effort } : {}),
        runtimeMode: "approval-required",
        interactionMode: "default",
        dataDir: deps.dataDir,
      },
      timeoutMs: SUMMARY_TIMEOUT_MS,
      signal,
    });
    const body = outcome.kind === "replied" ? parseSemanticHandoff(outcome.text) : undefined;
    if (!body) {
      log(
        `Used the built-in handoff on ${thread.id}: ${outcome.kind === "failed" ? outcome.reason : "the summary missed required sections"}`,
      );
      return undefined;
    }
    const focusLine = focus && focus.trim().length > 0 ? [`Focus: ${singleLine(focus, 400)}`] : [];
    return truncate(
      [formatHandoffHeader(thread), ...focusLine, body, ...buildLiveStateSections(db, thread)].join(
        "\n\n",
      ),
      MAX_SUMMARY_CHARS,
    );
  };

  const runPipeline = async (
    threadId: string,
    options: { readonly reason: RolloverReason; readonly focus?: string },
    signal: AbortSignal,
  ): Promise<CompactThreadResult | undefined> => {
    const stopped = () => signal.aborted || deps.isDisposed();
    const initial = readThreadById(db, threadId);
    const agent = initial ? readAgentByPrimaryThreadId(db, threadId) : null;
    if (!initial) return undefined;
    const since = new Date().toISOString();
    const emitStage = (stage: CompactionStage) =>
      eventBus.publishSync({
        kind: "thread.compaction",
        threadId: initial.id,
        state: { kind: "running", since, reason: options.reason, stage },
      });
    try {
      if (agent) {
        if (options.reason !== "overflow") {
          emitStage("flushing-memories");
          await flushMemories(initial, agent, options.reason, signal);
          if (stopped()) return undefined;
        }
        for (const memory of consolidateDuplicateMemories(db, agent.id, new Date().toISOString())) {
          eventBus.publishSync({
            kind: "agent.memory.deleted",
            agentId: agent.id,
            memoryId: memory.id,
          });
        }
      }
      const thread = readThreadById(db, threadId);
      if (!thread) return undefined;
      let summary: string | undefined;
      if (agent) {
        emitStage("summarizing");
        summary = await semanticSummary(thread, agent, options.focus, signal).catch(
          () => undefined,
        );
      }
      const latest = readThreadById(db, threadId);
      if (stopped() || !latest) return undefined;
      emitStage("rolling-over");
      const result = rolloverThreadSession({
        db,
        thread: latest,
        ...(options.focus !== undefined ? { focus: options.focus } : {}),
        forceSummary: options.reason === "manual",
        ...(summary !== undefined ? { summary } : {}),
      });
      eventBus.publishSync({ kind: "thread.upserted", thread: result.thread });
      return result;
    } finally {
      eventBus.publishSync({
        kind: "thread.compaction",
        threadId: initial.id,
        state: { kind: "finished" },
      });
    }
  };

  const hold = <A>(threadId: string, work: (signal: AbortSignal) => Promise<A>): Promise<A> => {
    const controller = new AbortController();
    const done = work(controller.signal).finally(() => running.delete(threadId));
    running.set(threadId, { done, stop: () => controller.abort() });
    return done;
  };

  /** Settles once the thread's rollover ends, or undefined when none runs. */
  const inProgress = (threadId: string): Promise<void> | undefined => {
    const active = running.get(threadId);
    return active
      ? active.done.then(
          () => undefined,
          () => undefined,
        )
      : undefined;
  };

  const compact = async (
    thread: Thread,
    input?: CompactThreadInput,
  ): Promise<CompactThreadResult> => {
    if (running.has(thread.id)) {
      throw new Error("This thread is already compacting. Wait for it to finish, then try again.");
    }
    const focus = input?.focus;
    const result = await hold(thread.id, (signal) =>
      runPipeline(
        thread.id,
        { reason: "manual", ...(focus !== undefined ? { focus } : {}) },
        signal,
      ),
    );
    if (result) return result;
    const latest = readThreadById(db, thread.id);
    if (!latest || deps.isDisposed()) {
      throw new Error("The thread was deleted or the server is stopping, so it was not compacted.");
    }
    const fallback = rolloverThreadSession({
      db,
      thread: latest,
      ...(focus !== undefined ? { focus } : {}),
      forceSummary: true,
    });
    eventBus.publishSync({ kind: "thread.upserted", thread: fallback.thread });
    return fallback;
  };

  /** Starts a rollover when a completed turn filled the thread's context past the budget. */
  const afterTurnSettled = (threadId: string, status: TurnStatus): Promise<void> | undefined => {
    if (status !== "completed" || running.has(threadId) || deps.isDisposed()) return undefined;
    const thread = readThreadById(db, threadId);
    if (!thread) return undefined;
    const decision = decideAutoRollover(thread, readTurnsForThread(db, thread));
    if (decision.kind !== "rollover") return undefined;
    log(
      `Resetting the session on ${threadId}: ${decision.usedTokens} of ${decision.budgetTokens} budget tokens used.`,
    );
    return hold(threadId, (signal) => runPipeline(threadId, { reason: "budget" }, signal)).then(
      () => undefined,
      (error: unknown) => {
        log(`The automatic session reset on ${threadId} failed: ${String(error)}`);
      },
    );
  };

  const noteOverflowRecovery = (thread: Thread, failed: ThreadTurn) => {
    const now = new Date().toISOString();
    const seq =
      db
        .query<{ readonly next: number }, [string]>(
          "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM activities WHERE turn_id = ?",
        )
        .get(failed.id)?.next ?? 1;
    insertActivityRow(db, seq, {
      id: ActivityId.make(crypto.randomUUID()),
      turnId: failed.id,
      threadId: thread.id,
      kind: "compaction",
      label: "Compacted context",
      activeLabel: "Compacting context",
      detail: OVERFLOW_NOTICE,
      status: "completed",
      startedAt: now,
    });
    const turn = readTurnById(db, failed.id, thread.modelSelection);
    if (turn) eventBus.publishSync({ kind: "turn.upserted", turn });
  };

  /**
   * Compacts the session when a turn failed because it overflowed the context window. Resolves
   * true once the thread is in a fresh session and the turn should run again.
   */
  const afterTurnFailed = (threadId: string, failed: ThreadTurn): Promise<boolean> | undefined => {
    if (running.has(threadId) || deps.isDisposed()) return undefined;
    const thread = readThreadById(db, threadId);
    if (!thread || !decideOverflowRecovery(thread, readTurnsForThread(db, thread), failed)) {
      return undefined;
    }
    log(`Compacting ${threadId} after its context overflowed: ${failed.error ?? ""}`);
    return hold(threadId, (signal) => runPipeline(threadId, { reason: "overflow" }, signal)).then(
      (result) => {
        if (!result || result.sessionEpoch === (failed.sessionEpoch ?? 0)) return false;
        noteOverflowRecovery(result.thread, failed);
        return true;
      },
      (error: unknown) => {
        log(`The overflow recovery on ${threadId} failed: ${String(error)}`);
        return false;
      },
    );
  };

  const stop = (threadId: string) => running.get(threadId)?.stop();

  const dispose = () => {
    for (const active of running.values()) active.stop();
  };

  return { compact, afterTurnSettled, afterTurnFailed, inProgress, stop, dispose };
};
