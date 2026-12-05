import type {
  CompactThreadInput,
  CreateThreadInput,
  ProviderConfig,
  RespondApprovalInput,
  RewindThreadInput,
  SendTurnInput,
  Thread,
  ThreadStatus,
  TurnOrigin,
  UpdateThreadInput,
} from "@scuttle/contracts";
import { type ApprovalId, ThreadId, type TurnId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { antigravityAutomationBlockReason } from "../providers/antigravityPolicy.ts";
import { AttachmentService } from "./AttachmentService.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as EventBus from "./EventBus.ts";
import * as GitService from "./GitService.ts";
import { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProviderService from "./ProviderService.ts";
import { listCheckpointsByThread } from "./threadCheckpointStore.ts";
import {
  dispatchMidRunTurn,
  deferDuringRollover as deferQueued,
  startingTurn,
  type StartSteeringTurn,
  stopRunForPendingLocation,
} from "./threadQueueDispatch.ts";
import { prepareThreadForTurn, updateThreadState } from "./threadLocationUpdate.ts";
import { makeThreadQueueOps } from "./threadQueueOps.ts";
import { makeSessionRollovers } from "./sessionRollover.ts";
import { listQueuedTurnsByThread } from "./threadQueueStore.ts";
import {
  interruptThreadRun,
  readRewindPreflight,
  removeThreadResources,
  renameThreadTitle,
  runThreadRewind,
  settleThreadRow,
} from "./threadRewind.ts";
import {
  listAllThreads,
  readThreadById,
  readTurnsForThread,
  recoverInterruptedThreads,
} from "./threadStore.ts";
import {
  askUserOnThread,
  isValidApprovalResponse,
  resolvePendingApproval,
} from "./threadApprovals.ts";
import {
  type AskUserInput,
  ThreadServiceError,
  type ThreadServiceShape,
} from "./threadServiceTypes.ts";
import {
  buildTurnRunnerDeps,
  createThreadAndStartTurn,
  insertThreadWithProject,
  scuttleMcpServerFor,
  startPreparedTurn,
} from "./threadTurnDispatch.ts";
import { isAutomatedOrigin } from "./turnQueries.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import * as VisualizationStore from "./VisualizationStore.ts";
import * as WorktreeService from "./WorktreeService.ts";

export {
  type AskUserInput,
  type AskUserQuestionInput,
  type AskUserResult,
  ThreadServiceError,
  type ThreadServiceShape,
} from "./threadServiceTypes.ts";

export class ThreadService extends Context.Service<ThreadService, ThreadServiceShape>()(
  "scuttle/server/ThreadService",
) {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const config = yield* ServerConfig.ServerConfig;
  const eventBus = yield* EventBus.EventBus;
  const git = yield* GitService.GitService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderService.ProviderService;
  const checkpointService = yield* CheckpointService.CheckpointService;
  const attachments = yield* AttachmentService;
  const worktrees = yield* WorktreeService.WorktreeService;

  recoverInterruptedThreads(db);

  const activeRuns = new Map<string, ActiveRun>();
  const pendingApprovals = new Map<string, PendingApprovalResolver>();
  const deletingThreads = new Set<string>();
  const liveTurnBuffer = new LiveTurnBuffer(db);
  let disposed = false;

  yield* Effect.acquireRelease(Effect.void, () =>
    Effect.sync(() => {
      disposed = true;
      for (const active of activeRuns.values()) active.controller.abort();
      activeRuns.clear();
      pendingApprovals.clear();
      deletingThreads.clear();
      liveTurnBuffer.dispose();
    }),
  );

  const updateThreadStatus = (threadId: ThreadId, status: ThreadStatus): Thread | null => {
    if (disposed) return null;
    db.query("UPDATE threads SET status_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(status),
      new Date().toISOString(),
      threadId,
    );
    const updated = readThreadById(db, threadId);
    if (updated) eventBus.publishSync({ kind: "thread.upserted", thread: updated });
    return updated;
  };

  const rollovers = makeSessionRollovers({
    db,
    eventBus,
    getProviderConfig: (id) =>
      Effect.runPromise(
        providers.getConfig(id).pipe(Effect.option, Effect.map(Option.getOrUndefined)),
      ),
    mcpServerFor: (claims) => scuttleMcpServerFor(config.apiBaseUrlRef, claims),
    apiBaseUrl: () => config.apiBaseUrlRef.url,
    skillsRoot: config.skillsRoot,
    isDisposed: () => disposed,
  });
  yield* Effect.addFinalizer(() => Effect.sync(rollovers.dispose));

  const runState = { db, activeRuns, pendingApprovals };
  const locationDeps = { db, eventBus, git, worktrees, projects, updateThreadStatus };

  const { runnerDeps, drainQueue, isDrainingQueue } = buildTurnRunnerDeps({
    db,
    eventBus,
    git,
    worktrees,
    activeRuns,
    pendingApprovals,
    liveTurnBuffer,
    checkpointService,
    attachments,
    projects,
    providers,
    deletingThreads,
    apiBaseUrlRef: config.apiBaseUrlRef,
    skillsRoot: config.skillsRoot,
    maxTurnMs: config.limits.maxTurnMs,
    updateThreadStatus,
    isDisposed: () => disposed,
    rollovers,
  });

  const requireThread = Effect.fn("ThreadService.requireThread")(function* (threadId: ThreadId) {
    const thread = readThreadById(db, threadId);
    if (!thread)
      return yield* new ThreadServiceError({ detail: `Thread "${threadId}" was not found.` });
    return thread;
  });

  const requireEnabledProvider = Effect.fn("ThreadService.requireEnabledProvider")(function* (
    providerId: Thread["modelSelection"]["providerId"],
  ) {
    const providerConfig = yield* providers
      .getConfig(providerId)
      .pipe(Effect.mapError((err) => new ThreadServiceError({ detail: err.message })));
    if (!providerConfig.enabled) {
      return yield* new ThreadServiceError({
        detail: `Provider "${providerConfig.name}" is disabled. Enable it in Settings.`,
      });
    }
    return providerConfig;
  });

  const steeringTurnStarter =
    (existing: Thread, providerConfig: ProviderConfig): StartSteeringTurn =>
    (turnInput, supersede, claim) =>
      startPreparedTurn({
        db,
        eventBus,
        runnerDeps,
        existing: readThreadById(db, existing.id) ?? existing,
        turnInput,
        origin: turnInput.origin ?? "user",
        providerConfig,
        apiBaseUrl: config.apiBaseUrlRef.url,
        skillsRoot: config.skillsRoot,
        supersede,
        claim,
      });

  const list = () => Effect.sync(() => listAllThreads(db));

  const getDetail = Effect.fn("ThreadService.getDetail")(function* (threadId: ThreadId) {
    const thread = yield* requireThread(threadId);
    return {
      thread,
      turns: readTurnsForThread(db, thread).map((t) => liveTurnBuffer.overlayTurn(t)),
      checkpoints: listCheckpointsByThread(db, threadId),
      queuedTurns: listQueuedTurnsByThread(db, threadId),
      visualizations: VisualizationStore.listByThread(db, threadId),
    };
  });

  const createIdle = Effect.fn("ThreadService.createIdle")(
    (input: Parameters<ThreadServiceShape["createIdle"]>[0]) =>
      insertThreadWithProject({
        db,
        eventBus,
        worktrees,
        projects,
        input: { ...input, initialStatus: { kind: "idle" } },
      }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail }))),
  );

  const create = Effect.fn("ThreadService.create")(function* (input: CreateThreadInput) {
    const providerConfig = yield* requireEnabledProvider(input.modelSelection.providerId);
    return yield* createThreadAndStartTurn({
      db,
      eventBus,
      worktrees,
      projects,
      runnerDeps,
      input,
      providerConfig,
      apiBaseUrl: config.apiBaseUrlRef.url,
      skillsRoot: config.skillsRoot,
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  const deferDuringRollover = (threadId: ThreadId, turnInput: SendTurnInput, origin: TurnOrigin) =>
    Effect.promise(() =>
      deferQueued(rollovers.inProgress(threadId), { db, eventBus, threadId, turnInput, origin }),
    );

  const dispatchTurn = Effect.fn("ThreadService.dispatchTurn")(function* (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) {
    const existing = yield* requireThread(threadId);
    const providerConfig = yield* requireEnabledProvider(
      (input.modelSelection ?? existing.modelSelection).providerId,
    );
    const origin = options?.origin ?? "user";
    const early = yield* deferDuringRollover(threadId, input, origin);
    if (early) return early;
    if (isAutomatedOrigin(origin)) {
      const blocked = antigravityAutomationBlockReason(
        providerConfig,
        "automated background turns",
      );
      if (blocked !== null) return yield* new ThreadServiceError({ detail: blocked });
    }
    yield* Effect.promise(() => stopRunForPendingLocation(runState, threadId, input, origin));
    const prepared = activeRuns.has(threadId)
      ? existing
      : yield* prepareThreadForTurn(locationDeps, readThreadById(db, threadId) ?? existing).pipe(
          Effect.mapError((detail) => new ThreadServiceError({ detail })),
        );
    // Checked after the preparation, because a run or a rollover can start while it waits.
    const deferred = activeRuns.has(threadId)
      ? undefined
      : yield* deferDuringRollover(threadId, input, origin);
    if (deferred) return deferred;
    if (activeRuns.has(threadId)) {
      const outcome = yield* startingTurn(() =>
        dispatchMidRunTurn({
          db,
          eventBus,
          activeRuns,
          pendingApprovals,
          existing: prepared,
          turnInput: input,
          origin,
          startSteeringTurn: steeringTurnStarter(prepared, providerConfig),
        }),
      );
      if (outcome.error !== undefined || !outcome.result) {
        return yield* new ThreadServiceError({
          detail: outcome.error ?? "This thread already has a turn running.",
        });
      }
      return outcome.result;
    }
    const turn = yield* startingTurn(() =>
      startPreparedTurn({
        db,
        eventBus,
        runnerDeps,
        existing: prepared,
        turnInput: input,
        origin,
        providerConfig,
        apiBaseUrl: config.apiBaseUrlRef.url,
        skillsRoot: config.skillsRoot,
      }),
    );
    return { kind: "started" as const, turn };
  });

  const sendTurn = Effect.fn("ThreadService.sendTurn")(function* (
    threadId: ThreadId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) {
    const outcome = yield* dispatchTurn(threadId, input, options);
    if (outcome.kind === "queued") {
      return yield* new ThreadServiceError({
        detail: `Turn queued (${outcome.queuedTurn.id}) while thread is running.`,
      });
    }
    return outcome.turn;
  });

  const interrupt = (threadId: ThreadId, expectedTurnId?: TurnId) =>
    Effect.sync(() => {
      rollovers.stop(threadId);
      return interruptThreadRun(activeRuns, pendingApprovals, threadId, expectedTurnId);
    });

  const settle = Effect.fn("ThreadService.settle")(function* (
    threadId: ThreadId,
    settled: boolean,
  ) {
    yield* requireThread(threadId);
    return settleThreadRow(db, eventBus, threadId, settled);
  });

  const compact = Effect.fn("ThreadService.compact")(function* (
    threadId: ThreadId,
    input?: CompactThreadInput,
  ) {
    if (activeRuns.has(threadId)) {
      return yield* new ThreadServiceError({
        detail: "Stop the running turn before compacting this thread.",
      });
    }
    const existing = yield* requireThread(threadId);
    const result = yield* Effect.tryPromise({
      try: () => rollovers.compact(existing, input),
      catch: (error) =>
        new ThreadServiceError({ detail: error instanceof Error ? error.message : String(error) }),
    });
    void drainQueue(threadId).catch(() => undefined);
    return result;
  });

  const rewindThread = Effect.fn("ThreadService.rewindThread")(function* (
    threadId: ThreadId,
    input: RewindThreadInput,
  ) {
    const thread = yield* requireThread(threadId);
    return yield* runThreadRewind({
      db,
      eventBus,
      checkpointService,
      activeRuns,
      thread,
      input,
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  const queue = makeThreadQueueOps({
    db,
    eventBus,
    activeRuns,
    pendingApprovals,
    requireThread,
    requireEnabledProvider,
    steeringTurnStarter,
    drainQueue,
    isDrainingQueue,
  });

  const listVisualizations = Effect.fn("ThreadService.listVisualizations")(function* (
    threadId: ThreadId,
  ) {
    yield* requireThread(threadId);
    return VisualizationStore.listByThread(db, threadId);
  });

  const update = Effect.fn("ThreadService.update")(function* (
    threadId: ThreadId,
    input: UpdateThreadInput,
  ) {
    const existing = yield* requireThread(threadId);
    const project = yield* projects
      .get(existing.projectId)
      .pipe(Effect.mapError((err) => new ThreadServiceError({ detail: err.message })));
    return yield* updateThreadState({
      db,
      eventBus,
      git,
      worktrees,
      activeRuns,
      existing,
      project,
      input,
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  const remove = Effect.fn("ThreadService.remove")(function* (
    threadId: ThreadId,
    options?: { readonly discardWorktreeChanges: boolean },
  ) {
    const existing = yield* requireThread(threadId);
    deletingThreads.add(threadId);
    try {
      yield* interrupt(threadId);
      yield* removeThreadResources({
        db,
        eventBus,
        worktrees,
        projects,
        checkpointService,
        existing,
        threadId,
        discardWorktreeChanges: options?.discardWorktreeChanges === true,
      });
    } finally {
      deletingThreads.delete(threadId);
    }
  });

  const respondApproval = Effect.fn("ThreadService.respondApproval")(function* (
    threadId: ThreadId,
    approvalId: ApprovalId,
    input: RespondApprovalInput,
  ) {
    if (!isValidApprovalResponse(input)) {
      return yield* new ThreadServiceError({
        detail: "Approval response must include optionId, answers, or dismissed=true.",
      });
    }
    const resolved = resolvePendingApproval({
      db,
      eventBus,
      pendingApprovals,
      updateThreadStatus,
      threadId,
      approvalId,
      response: input,
    });
    if (!resolved)
      return yield* new ThreadServiceError({ detail: "Approval request is no longer active." });
  });

  const askUser = Effect.fn("ThreadService.askUser")(function* (
    threadId: ThreadId,
    input: AskUserInput,
  ) {
    yield* requireThread(threadId);
    return yield* askUserOnThread({
      db,
      eventBus,
      activeRuns,
      pendingApprovals,
      updateThreadStatus,
      isDisposed: () => disposed,
      threadId,
      input,
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  return ThreadService.of({
    list,
    getDetail,
    create,
    createIdle,
    sendTurn,
    dispatchTurn,
    interrupt,
    settle,
    rename: (threadId, title) => renameThreadTitle(db, eventBus, threadId, title),
    compact,
    rewindThread,
    rewindPreflight: (threadId) =>
      Effect.map(requireThread(threadId), (thread) => readRewindPreflight(db, thread, activeRuns)),
    ...queue,
    listVisualizations,
    update,
    remove,
    respondApproval,
    askUser,
  });
});

export const layer = Layer.effect(ThreadService, make);
