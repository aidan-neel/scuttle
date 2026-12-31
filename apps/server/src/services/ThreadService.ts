import type {
  CreateThreadInput,
  ProviderConfig,
  RespondApprovalInput,
  RewindThreadInput,
  Thread,
  ThreadStatus,
  UpdateThreadInput,
} from "@scuttle/contracts";
import { type ApprovalId, ThreadId, type TurnId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ResourceWatcherService } from "./ResourceWatcherService.ts";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { AttachmentService } from "./AttachmentService.ts";
import * as CheckpointService from "./CheckpointService.ts";
import { environmentResolver } from "./environment/EnvironmentDirectory.ts";
import { listEnvironmentHandoffs } from "./environment/environmentHandoffStore.ts";
import { localPlacementProblem } from "./environment/localPlacement.ts";
import { remoteStartBlockReason } from "./environment/remoteTurnGuard.ts";
import { RemoteDelegationSupervisor } from "./environment/remote/RemoteDelegationSupervisor.ts";
import { readRemoteWorker } from "./environment/remote/remoteDelegationStore.ts";
import { RemoteEnvironmentClient } from "./environment/remote/RemoteEnvironmentClient.ts";
import { makeThreadMoves } from "./environment/threadMoves.ts";
import * as EventBus from "./EventBus.ts";
import * as GitService from "./GitService.ts";
import { makeRunGovernor } from "./governance/runGovernor.ts";
import { makeLiveTracker } from "./live/liveTracker.ts";
import { LiveActivityBuffer } from "./liveActivityBuffer.ts";
import { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProviderService from "./ProviderService.ts";
import { listCheckpointsByThread } from "./threadCheckpointStore.ts";
import type { StartSteeringTurn } from "./threadQueueDispatch.ts";
import { updateThreadState } from "./threadLocationUpdate.ts";
import { makeThreadCleanup } from "./threadCleanup.ts";
import { makeThreadQueueOps } from "./threadQueueOps.ts";
import { makeThreadContextOps } from "./threadCompaction.ts";
import { makeQuotaFailover, withQuotaFailover } from "./quotaFailover.ts";
import { makeSessionRollovers } from "./sessionRollover.ts";
import { listQueuedTurnsByThread } from "./threadQueueStore.ts";
import {
  interruptThreadRun,
  readRewindPreflight,
  removeThreadTree,
  renameThreadTitle,
  runThreadRewind,
  settleThreadRow,
} from "./threadRewind.ts";
import { readThreadById, readTurnsForThread, recoverInterruptedThreads } from "./threadStore.ts";
import { askUserOnThread } from "./askUser.ts";
import { respondToOpenQuestion } from "./openQuestionReply.ts";
import { isValidApprovalResponse, resolvePendingApproval } from "./threadApprovals.ts";
import { makeThreadPageOps } from "./threadPageOps.ts";
import {
  type AskUserInput,
  ThreadServiceError,
  type ThreadServiceShape,
} from "./threadServiceTypes.ts";
import {
  buildTurnRunnerDeps,
  createThreadAndStartTurn,
  startPreparedTurn,
} from "./threadTurnDispatch.ts";
import { scuttleMcpServerFor } from "./scuttleMcpRegistry.ts";
import { insertThreadWithProject } from "./threadInsert.ts";
import { makeThreadTurnSend } from "./threadTurnSend.ts";
import { turnLaunchConfig } from "./turnLaunchConfig.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import { UsageLimitService } from "./UsageLimitService.ts";
import * as VisualizationStore from "./VisualizationStore.ts";
import * as WorktreeService from "./WorktreeService.ts";

const toServiceError = (error: { readonly message: string }) =>
  new ThreadServiceError({ detail: error.message });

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
  const resolveEnvironment = yield* environmentResolver;

  recoverInterruptedThreads(db);

  const activeRuns = new Map<string, ActiveRun>();
  const pendingApprovals = new Map<string, PendingApprovalResolver>();
  const deletingThreads = new Set<string>();
  const liveTurnBuffer = new LiveTurnBuffer(db);
  const liveActivityBuffer = new LiveActivityBuffer(db);
  const liveTracker = makeLiveTracker({ eventBus });
  let disposed = false;

  yield* Effect.acquireRelease(Effect.void, () =>
    Effect.sync(() => {
      disposed = true;
      for (const active of activeRuns.values()) active.controller.abort();
      activeRuns.clear();
      pendingApprovals.clear();
      deletingThreads.clear();
      liveTurnBuffer.dispose();
      liveActivityBuffer.dispose();
      liveTracker.dispose();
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
    authToken: config.authToken,
    skillsRoot: config.skillsRoot,
    dataDir: config.dataDir,
    isDisposed: () => disposed,
  });
  yield* Effect.addFinalizer(() => Effect.sync(rollovers.dispose));
  const usageLimits = Option.getOrUndefined(yield* Effect.serviceOption(UsageLimitService));
  const failover = makeQuotaFailover({
    db,
    eventBus,
    providers: () => Effect.runSync(providers.listSnapshots()),
    limits: () => (usageLimits ? Effect.runSync(usageLimits.cached()) : []),
    isDisposed: () => disposed,
  });

  const runs = makeRunGovernor({
    db,
    eventBus,
    activeRuns,
    pendingApprovals,
    updateThreadStatus,
    startQueue: (threadId) => boundary.requestDrain(threadId),
  });

  const { runnerDeps, drainQueue, boundary } = buildTurnRunnerDeps({
    db,
    eventBus,
    governor: runs,
    git,
    worktrees,
    activeRuns,
    pendingApprovals,
    liveTurnBuffer,
    liveActivityBuffer,
    recordLiveOutput: liveTracker.recordOutput,
    checkpointService,
    attachments,
    projects,
    providers,
    deletingThreads,
    apiBaseUrlRef: config.apiBaseUrlRef,
    ...turnLaunchConfig(config),
    dataDir: config.dataDir,
    workerContext: (yield* ResourceWatcherService).workerContext,
    maxTurnMs: config.limits.maxTurnMs,
    updateThreadStatus,
    isDisposed: () => disposed,
    applyPendingEnvironmentMove: (threadId, after) => moves.pending.applyPending(threadId, after),
    rollovers: withQuotaFailover(rollovers, failover),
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
        ...turnLaunchConfig(config),
        supersede,
        claim,
      });

  const pageOps = makeThreadPageOps({ db, liveTurnBuffer, liveActivityBuffer, requireThread });

  const getDetail = Effect.fn("ThreadService.getDetail")(function* (threadId: ThreadId) {
    const thread = yield* requireThread(threadId);
    liveActivityBuffer.flushThread(threadId);
    return {
      thread,
      turns: readTurnsForThread(db, thread).map((t) => liveTurnBuffer.overlayTurn(t)),
      checkpoints: listCheckpointsByThread(db, threadId),
      queuedTurns: listQueuedTurnsByThread(db, threadId),
      visualizations: VisualizationStore.listByThread(db, threadId),
      environmentHandoffs: listEnvironmentHandoffs(db, threadId),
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
    const environment =
      input.environmentId === undefined
        ? undefined
        : yield* resolveEnvironment(input.environmentId).pipe(Effect.mapError(toServiceError));
    const project = yield* projects.get(input.projectId).pipe(Effect.mapError(toServiceError));
    const misplaced = localPlacementProblem(project, environment);
    if (misplaced !== null) return yield* new ThreadServiceError({ detail: misplaced });
    const blocked = remoteStartBlockReason(
      environment === undefined ? (project.environment ?? null) : environment,
    );
    if (blocked !== null) return yield* new ThreadServiceError({ detail: blocked });
    return yield* createThreadAndStartTurn({
      db,
      eventBus,
      worktrees,
      projects,
      runnerDeps,
      input,
      environment,
      providerConfig,
      apiBaseUrl: config.apiBaseUrlRef.url,
      ...turnLaunchConfig(config),
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  const { dispatchTurn, sendTurn, turnState } = makeThreadTurnSend({
    db,
    eventBus,
    activeRuns,
    pendingApprovals,
    runnerDeps,
    locationDeps: { db, eventBus, git, worktrees, projects, updateThreadStatus },
    apiBaseUrl: () => config.apiBaseUrlRef.url,
    ...turnLaunchConfig(config),
    rolloverInProgress: rollovers.inProgress,
    boundary,
    requireThread,
    requireEnabledProvider,
    steeringTurnStarter,
  });

  const interrupt = (threadId: ThreadId, expectedTurnId?: TurnId) =>
    Effect.sync(() => {
      rollovers.stop(threadId);
      return interruptThreadRun(activeRuns, pendingApprovals, threadId, expectedTurnId);
    });

  const removalDeps = { db, eventBus, worktrees, checkpointService, interrupt };
  const cleanup = yield* makeThreadCleanup({ ...removalDeps, activeRuns });

  const settle = Effect.fn("ThreadService.settle")(function* (
    threadId: ThreadId,
    settled: boolean,
  ) {
    yield* requireThread(threadId);
    return settleThreadRow(db, eventBus, threadId, settled);
  });

  const { clear, compact } = makeThreadContextOps({
    db,
    eventBus,
    activeRuns,
    rollovers,
    requireThread,
    drainQueue,
  });

  const supervisor = yield* RemoteDelegationSupervisor;
  const moves = makeThreadMoves({
    db,
    eventBus,
    git,
    projects,
    providers,
    client: yield* RemoteEnvironmentClient,
    activeRuns,
    boundary,
    compact: rollovers.compact,
    resolveEnvironment,
    interrupt,
    updateThreadStatus,
    drainQueue,
    welcomeCrew: supervisor.welcome,
  });
  yield* Effect.addFinalizer(() => Effect.sync(moves.pending.dispose));
  moves.pending.resumeLeftovers();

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
    isDrainingQueue: boundary.isHeld,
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
    yield* removeThreadTree({
      ...removalDeps,
      projects,
      deletingThreads,
      existing,
      threadId,
      discardWorktreeChanges: options?.discardWorktreeChanges === true,
    });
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
    if (readRemoteWorker(db, threadId)) {
      return yield* supervisor
        .respondApproval(threadId, approvalId, input)
        .pipe(Effect.mapError(toServiceError));
    }
    const reply = { db, eventBus, updateThreadStatus, threadId, approvalId, response: input };
    const isDisposed = () => disposed;
    if (
      !resolvePendingApproval({ ...reply, pendingApprovals }) &&
      !respondToOpenQuestion({ ...reply, activeRuns, drainQueue, isDisposed })
    )
      return yield* new ThreadServiceError({ detail: "Approval request is no longer active." });
  });

  const askUser = Effect.fn("ThreadService.askUser")(function* (
    threadId: ThreadId,
    input: AskUserInput,
    options?: { readonly signal?: AbortSignal },
  ) {
    yield* requireThread(threadId);
    return yield* askUserOnThread({
      liveTurnBuffer,
      db,
      eventBus,
      activeRuns,
      pendingApprovals,
      updateThreadStatus,
      isDisposed: () => disposed,
      threadId,
      input,
      requestSignal: options?.signal,
    }).pipe(Effect.mapError((detail) => new ThreadServiceError({ detail })));
  });

  return ThreadService.of({
    localThreadHost: moves.host,
    settleHandoffs: moves.settleHandoffs,
    list: pageOps.list,
    listPage: pageOps.listPage,
    listHistoryPage: pageOps.listHistoryPage,
    listLive: () => Effect.sync(liveTracker.snapshot),
    hasActiveRuns: () => Effect.sync(() => activeRuns.size > 0 || pendingApprovals.size > 0),
    get: requireThread,
    getDetail,
    readTurnWindow: pageOps.readTurnWindow,
    create,
    createIdle,
    sendTurn,
    dispatchTurn,
    turnState,
    interrupt,
    settle,
    rename: (threadId, title) => renameThreadTitle(db, eventBus, threadId, title),
    clear,
    compact,
    moveEnvironment: moves.moveEnvironment,
    previewEnvironmentMove: moves.preview,
    queueEnvironmentMove: moves.pending.request,
    rewindThread,
    rewindPreflight: (threadId, checkpointOrdinal) =>
      Effect.flatMap(requireThread(threadId), (thread) =>
        readRewindPreflight({ db, checkpointService, activeRuns, thread, checkpointOrdinal }),
      ),
    ...queue,
    listVisualizations,
    update,
    remove,
    ...cleanup,
    respondApproval,
    askUser,
    runs,
    sendToUser: (threadId, message) =>
      Effect.sync(() => activeRuns.get(threadId)?.say?.(message) ?? false),
  });
});

export const layer = Layer.effect(ThreadService, make);
