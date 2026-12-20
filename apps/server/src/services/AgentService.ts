import { omitUndefined } from "@scuttle/shared/object";
import { formatAgentName } from "@scuttle/shared/agentName";
import type {
  Agent,
  AgentDetail,
  CreateAgentInput,
  SendTurnInput,
  SetupAgentStartInput,
  TurnOrigin,
  UpdateAgentInput,
} from "@scuttle/contracts";
import { AgentId, ProjectId, type ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { pruneAttachments } from "./AttachmentService.ts";
import { makeAgentEnvironmentMove } from "./environment/agentEnvironmentMove.ts";
import { localPlacementProblem } from "./environment/localPlacement.ts";
import { RemoteDelegationSupervisor } from "./environment/remote/RemoteDelegationSupervisor.ts";
import { environmentResolver } from "./environment/EnvironmentDirectory.ts";
import * as EventBus from "./EventBus.ts";
import * as GitForgeService from "./GitForgeService.ts";
import * as GitService from "./GitService.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProviderService from "./ProviderService.ts";
import { ResourceWatcherService } from "./ResourceWatcherService.ts";
import { WorktreeService } from "./WorktreeService.ts";
import * as ThreadService from "./ThreadService.ts";
import { readAgentTokens } from "./agent/agentTokens.ts";
import { makeAgentCreator } from "./agent/agentCreate.ts";
import { makeAgentBounceOps } from "./agent/agentBounceOps.ts";
import { forkCheckInScheduler } from "./agent/agentCheckInScheduler.ts";
import { advanceLinkedIssue } from "./agent/agentIssueTransitions.ts";
import { makeAgentDelegationOps } from "./agent/agentDelegationOps.ts";
import { makeCrewFindingOps } from "./agent/crewFindings.ts";
import { issueAttachmentIds } from "./agent/agentIssueAttachments.ts";
import { makeAgentIssueOps } from "./agent/agentIssueOps.ts";
import { ForgeAccounts } from "./gitForge/forgeAccounts.ts";
import { makeAgentMemoryOps } from "./agent/agentMemoryOps.ts";
import { makeAgentScratchpadOps } from "./agent/agentScratchpadOps.ts";
import {
  buildSetupStartPrompt,
  DEFAULT_MASTER_AGENT_NAME,
  DEFAULT_MASTER_AGENT_PURPOSE,
} from "./agent/agentPrompts.ts";
import { makeThreadRestartResume } from "./agent/threadRestartResume.ts";
import type { UnifiedAgentServiceShape } from "./agent/agentServiceTypes.ts";
import {
  collectAgentOwnedWork,
  purgeAgentRows,
  purgeOrphanedAgentRows,
  recoverStaleDelegations,
} from "./agent/agentMaintenanceStore.ts";
import {
  buildUpdatedAgent,
  listAgents,
  listCheckIns,
  listMemories,
  listProjectsMissingAgents,
  readDefaultAgent,
  readAgentById,
  updateAgentRow,
} from "./agent/agentStore.ts";
import {
  listActiveDelegationLinks,
  listDelegations,
  listDelegationsByParentThread,
  listIssues,
  readDelegationByDelegationId,
} from "./agent/agentWorkStore.ts";
import { readThreadById } from "./threadStore.ts";
import { refreshLocalThreadBranch } from "./threadLocationUpdate.ts";
import { type CompletionProbe, makeCompletionProbe } from "./agent/completionCheck.ts";
import {
  AgentServiceError,
  toInvalidError,
  toNotFoundError,
  toRejectedError,
} from "./agent/errors.ts";
import {
  makeAgentPromoteOps,
  makePromotionModel,
  type PromotionModel,
} from "./agent/agentPromoteOps.ts";
import type { FetchFn } from "./gitForge/forgeHttp.ts";
import { type CommandRunner, runCommand } from "./gitForge/processRunner.ts";

export { AgentServiceError } from "./agent/errors.ts";

export interface AgentServiceOptions {
  readonly runner: CommandRunner;
  readonly fetch: FetchFn;
  readonly enableCheckInScheduler?: boolean;
  readonly askParentTimeoutMs?: number;
  readonly wakeupDebounceMs?: number;
  readonly completionProbe?: CompletionProbe;
  readonly promotionModel?: PromotionModel;
}

const DEFAULT_OPTIONS: AgentServiceOptions = {
  runner: runCommand,
  fetch: (input, init) => fetch(input, init),
  enableCheckInScheduler: true,
};

const notFound = (detail: string) => new AgentServiceError({ reason: "not-found", detail });

export class AgentService extends Context.Service<AgentService, UnifiedAgentServiceShape>()(
  "scuttle/server/AgentService",
) {}

export const makeAgentService = (options: AgentServiceOptions = DEFAULT_OPTIONS) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const config = yield* ServerConfig.ServerConfig;
    const eventBus = yield* EventBus.EventBus;
    const projects = yield* ProjectService.ProjectService;
    const providers = yield* ProviderService.ProviderService;
    const threads = yield* ThreadService.ThreadService;
    const git = yield* GitService.GitService;
    const gitForge = yield* GitForgeService.GitForgeService;
    const resolveEnvironment = yield* environmentResolver;

    const recovered = recoverStaleDelegations(db);
    for (const id of recovered.canceled) {
      const canceled = readDelegationByDelegationId(db, id);
      if (canceled) advanceLinkedIssue(db, eventBus, canceled);
    }
    yield* Effect.forkScoped(
      Effect.try(() => purgeOrphanedAgentRows(db)).pipe(
        Effect.delay(5000),
        Effect.catch((error) => Effect.logWarning("Agent orphan cleanup failed", error)),
      ),
    );

    const requireAgent = (agentId: AgentId): Effect.Effect<Agent, AgentServiceError> =>
      Effect.sync(() => readAgentById(db, agentId)).pipe(
        Effect.flatMap((agent) =>
          agent !== null
            ? Effect.succeed(agent)
            : Effect.fail(notFound(`Agent "${agentId}" was not found.`)),
        ),
      );

    const createAgentForProject = makeAgentCreator({ db, eventBus, providers, threads, git });

    const seedLock = Semaphore.makeUnsafe(1);
    const ensureSeeded = Effect.fn("AgentService.ensureSeeded")(function* () {
      if (readDefaultAgent(db) === null) {
        const scratch = yield* projects.ensureScratch({}).pipe(Effect.orDie);
        yield* createAgentForProject({
          project: scratch,
          name: DEFAULT_MASTER_AGENT_NAME,
          purpose: DEFAULT_MASTER_AGENT_PURPOSE,
          isDefault: true,
          runtime: "local",
          useGlobalContext: true,
        }).pipe(
          Effect.catch((error) =>
            readDefaultAgent(db) === null ? Effect.die(error) : Effect.void,
          ),
        );
      }
      const missing = listProjectsMissingAgents(db);
      for (const row of missing) {
        const project = yield* projects.get(ProjectId.make(row.id)).pipe(Effect.option);
        if (project._tag !== "Some") continue;
        yield* createAgentForProject({
          project: project.value,
          name: formatAgentName(project.value.name, "Agent"),
        }).pipe(Effect.ignore);
      }
    }, seedLock.withPermit);

    const sendThreadTurn = Effect.fn("AgentService.sendThreadTurn")(function* (
      threadId: ThreadId,
      input: SendTurnInput,
      turnOptions?: { readonly origin?: TurnOrigin },
    ) {
      return yield* threads
        .sendTurn(threadId, input, turnOptions)
        .pipe(Effect.mapError(toRejectedError));
    });

    const sendTurn = Effect.fn("AgentService.sendTurn")(function* (
      agentId: AgentId,
      input: SendTurnInput,
      turnOptions?: { readonly origin?: TurnOrigin },
    ) {
      const agent = yield* requireAgent(agentId);
      return yield* sendThreadTurn(agent.primaryThreadId, input, turnOptions);
    });

    const dispatchTurn = Effect.fn("AgentService.dispatchTurn")(function* (
      agentId: AgentId,
      input: SendTurnInput,
    ) {
      const agent = yield* requireAgent(agentId);
      return yield* threads
        .dispatchTurn(agent.primaryThreadId, input)
        .pipe(Effect.mapError(toRejectedError));
    });

    const crewFindingOps = makeCrewFindingOps(db);
    const memoryOps = makeAgentMemoryOps({ db, eventBus, requireAgent });
    const scratchpadOps = makeAgentScratchpadOps({ db, requireAgent });
    const issueOps = makeAgentIssueOps({
      db,
      eventBus,
      git,
      runner: options.runner,
      fetch: options.fetch,
      accounts: yield* ForgeAccounts,
      requireAgent,
      sendAgentTurn: sendTurn,
    });
    const bounceOps = makeAgentBounceOps({
      db,
      eventBus,
      requireAgent,
      sendThreadTurn,
      interruptThreadTurn: threads.interrupt,
      ...omitUndefined({ askParentTimeoutMs: options.askParentTimeoutMs }),
    });
    const promoteOps = makeAgentPromoteOps({
      db,
      eventBus,
      projects,
      promotionModel:
        options.promotionModel ?? makePromotionModel({ db, providers, dataDir: config.dataDir }),
    });
    const supervisor = yield* RemoteDelegationSupervisor;
    const watcher = yield* ResourceWatcherService;
    const delegationOps = makeAgentDelegationOps({
      scope: yield* Effect.scope,
      worktrees: yield* WorktreeService,
      cancelRemoteTask: supervisor.cancelRemoteTask,
      db,
      eventBus,
      projects,
      providers,
      threads,
      git,
      gitForge,
      requireAgent,
      sendAgentTurn: sendTurn,
      sendThreadTurn,
      bounceOps,
      workerBlock: () => watcher.workerBlock(),
      maxActiveWorkers: watcher.limit,
      completionProbe: options.completionProbe ?? makeCompletionProbe(options.runner),
      ...omitUndefined({ wakeupDebounceMs: options.wakeupDebounceMs }),
    });

    yield* Effect.forkScoped(delegationOps.monitorQueue);
    const threadResume = makeThreadRestartResume({ db, threads });

    supervisor.bind({
      delegationLeftActive: delegationOps.delegationLeftActive,
      enqueueQuestion: bounceOps.enqueueQuestion,
    });
    delegationOps.reconcileRecoveredDelegations(recovered.settle);

    yield* Effect.acquireRelease(
      Effect.sync(() =>
        eventBus.subscribe((event) => {
          if (event.kind === "turn.upserted") delegationOps.handleTurnSettled(event.turn);
          if (event.kind === "thread.upserted") delegationOps.handleThreadUpserted(event.thread);
          if (event.kind === "approval.updated")
            delegationOps.handleApprovalUpdated(event.approval);
          if (event.kind === "queue.updated")
            delegationOps.handleQueueUpdated(event.threadId, event.queuedTurns);
          if (event.kind === "thread.deleted")
            delegationOps.handleThreadDeleted(event.threadId, event.parentThreadId);
        }),
      ),
      (unsubscribe) =>
        Effect.sync(() => {
          unsubscribe();
          delegationOps.dispose();
          bounceOps.dispose();
        }),
    );

    if (options.enableCheckInScheduler ?? true) {
      yield* forkCheckInScheduler({
        listAgents: () => listAgents(db),
        runCheckIn: delegationOps.runCheckIn,
      });
    }

    const list = Effect.fn("AgentService.list")(function* () {
      yield* ensureSeeded();
      return listAgents(db);
    });

    const getDetail = Effect.fn("AgentService.getDetail")(function* (agentId: AgentId) {
      yield* ensureSeeded();
      const agent = yield* requireAgent(agentId);
      yield* refreshLocalThreadBranch({ db, eventBus, git, projects }, agent.primaryThreadId).pipe(
        Effect.mapError(toNotFoundError),
      );
      const primaryThread = yield* threads
        .getDetail(agent.primaryThreadId)
        .pipe(Effect.mapError(toNotFoundError));
      return {
        agent,
        primaryThread,
        memories: listMemories(db, agent.id, 100),
        issues: listIssues(db, agent.id),
        delegations: listDelegations(db, agent.id),
        checkIns: listCheckIns(db, agent.id),
      } satisfies AgentDetail;
    });

    const create = Effect.fn("AgentService.create")(function* (input: CreateAgentInput) {
      if (!input.projectId && !input.path) {
        return yield* new AgentServiceError({
          reason: "invalid",
          detail: "Either projectId or path is required.",
        });
      }
      const environment =
        input.environmentId === undefined
          ? undefined
          : yield* resolveEnvironment(input.environmentId).pipe(Effect.mapError(toInvalidError));
      const project = input.projectId
        ? yield* projects.get(input.projectId).pipe(Effect.mapError(toNotFoundError))
        : yield* projects
            .create({ path: input.path!, ...omitUndefined({ environmentId: input.environmentId }) })
            .pipe(Effect.mapError(toInvalidError));
      const misplaced = localPlacementProblem(project, environment);
      if (misplaced !== null) return yield* toInvalidError({ message: misplaced });
      const created = yield* createAgentForProject({
        project,
        name: input.name.trim(),
        ...omitUndefined({
          avatar: input.avatar,
          purpose: input.purpose,
          runtime: input.runtime,
          modelSelection: input.modelSelection,
          modelStack: input.modelStack,
          instructionsMd: input.instructionsMd,
          useGlobalContext: input.useGlobalContext,
          checkInIntervalMinutes: input.checkInIntervalMinutes,
          environment,
        }),
      });
      if (input.startOnboarding === true) {
        yield* startSetup(created.id).pipe(Effect.ignore);
      }
      return created;
    });

    const update = Effect.fn("AgentService.update")(function* (
      agentId: AgentId,
      input: UpdateAgentInput,
    ) {
      const existing = yield* requireAgent(agentId);
      const updated = buildUpdatedAgent(existing, input);
      const runtimeChanged = input.runtime !== undefined && input.runtime !== existing.runtime;
      const nameChanged = input.name !== undefined && updated.name !== existing.name;
      const modelProvided = input.modelSelection !== undefined;
      if (runtimeChanged || nameChanged || modelProvided) {
        yield* threads
          .update(existing.primaryThreadId, {
            ...(runtimeChanged ? { runtime: updated.runtime } : {}),
            ...(nameChanged ? { title: updated.name } : {}),
            ...(modelProvided ? { modelSelection: updated.modelSelection } : {}),
          })
          .pipe(Effect.mapError(toRejectedError));
      }
      updateAgentRow(db, updated);
      eventBus.publishSync({ kind: "agent.upserted", agent: updated });
      return updated;
    });

    const remove = Effect.fn("AgentService.remove")(function* (agentId: AgentId, images?: "keep") {
      const existing = yield* requireAgent(agentId);
      if (existing.isDefault === true) {
        return yield* new AgentServiceError({
          reason: "rejected",
          detail: `${existing.name} is the default Scuttle agent and cannot be removed.`,
        });
      }
      const reason = "Agent was deleted.";
      bounceOps.cancelPendingForAgent(existing.id, reason);
      const work = collectAgentOwnedWork(db, existing.id, existing.primaryThreadId);
      for (const delegationId of work.delegationIds)
        bounceOps.cancelForDelegation(delegationId, reason);
      const imageIds = images === "keep" ? [] : issueAttachmentIds(listIssues(db, existing.id));
      purgeAgentRows(db, existing.id, work);
      for (const taskId of work.scheduledTaskIds) {
        eventBus.publishSync({ kind: "schedule.deleted", taskId });
      }
      for (const watch of work.prWatches) {
        eventBus.publishSync({
          kind: "prWatch.deleted",
          watchId: watch.id,
          threadId: watch.threadId,
        });
      }
      for (const threadId of [...work.childThreadIds, existing.primaryThreadId]) {
        yield* threads
          .remove(threadId)
          .pipe(
            Effect.catch((err) =>
              Effect.logWarning(
                `Agent ${existing.id}: thread ${threadId} not removed: ${err.message}`,
              ),
            ),
          );
      }
      eventBus.publishSync({ kind: "agent.deleted", agentId: existing.id });
      yield* pruneAttachments(db, imageIds);
    });

    const startSetup = Effect.fn("AgentService.startSetup")(function* (
      agentId: AgentId,
      input?: SetupAgentStartInput,
    ) {
      const agent = yield* requireAgent(agentId);
      const prompt = buildSetupStartPrompt(agent, input?.instructions);
      return yield* sendTurn(agentId, { prompt }, { origin: "system" });
    });

    return AgentService.of({
      list,
      getDetail,
      getTokens: Effect.fn("AgentService.getTokens")(function* (agentId: AgentId) {
        const agent = yield* requireAgent(agentId);
        return readAgentTokens(db, agent.primaryThreadId);
      }),
      create,
      moveEnvironment: makeAgentEnvironmentMove({ db, threads }),
      update,
      remove,
      promoteThread: promoteOps.promote,
      sendTurn,
      dispatchTurn,
      startSetup,
      listMemories: memoryOps.list,
      searchMemories: memoryOps.search,
      createMemory: memoryOps.create,
      updateMemory: memoryOps.update,
      deleteMemory: memoryOps.remove,
      readScratchpad: scratchpadOps.read,
      writeScratchpad: scratchpadOps.write,
      listAllIssues: issueOps.listAll,
      listIssues: issueOps.list,
      listIssueAttachmentFiles: issueOps.listAttachmentFiles,
      listIssueActivities: issueOps.listActivities,
      createIssue: issueOps.create,
      updateIssue: issueOps.update,
      addIssueComment: issueOps.addComment,
      deleteIssue: issueOps.remove,
      syncIssues: issueOps.sync,
      assignIssue: delegationOps.assignIssue,
      listDelegations: (agentId) =>
        requireAgent(agentId).pipe(Effect.map((agent) => listDelegations(db, agent.id))),
      delegateTask: delegationOps.delegateTask,
      cancelDelegation: delegationOps.cancelDelegation,
      askParent: bounceOps.askParent,
      answerDelegationQuestion: bounceOps.answerQuestion,
      listDelegationQuestions: bounceOps.listQuestions,
      runCheckIn: delegationOps.runCheckIn,
      listActiveDelegationLinks: () => Effect.sync(() => listActiveDelegationLinks(db)),
      listThreadDelegations: (parentThreadId) =>
        readThreadById(db, parentThreadId)
          ? Effect.sync(() => listDelegationsByParentThread(db, parentThreadId))
          : Effect.fail(notFound(`Thread "${parentThreadId}" was not found.`)),
      delegateFromThread: delegationOps.delegateFromThread,
      delegateSeats: delegationOps.delegateSeats,
      getDelegation: (delegationId) => {
        const delegation = readDelegationByDelegationId(db, delegationId);
        return delegation
          ? Effect.succeed(delegation)
          : Effect.fail(notFound(`Delegation "${delegationId}" was not found.`));
      },
      cancelDelegationById: delegationOps.cancelDelegationById,
      stopThread: delegationOps.stopThread,
      stopWorkers: delegationOps.stopWorkers,
      steerDelegation: delegationOps.steerDelegation,
      listCrewApprovals: delegationOps.listCrewApprovals,
      messageDelegation: delegationOps.messageDelegation,
      messagePeer: delegationOps.messagePeer,
      crewFindings: crewFindingOps.crewFindings,
      resumeAfterRestart: () =>
        Effect.sync(() => {
          delegationOps.settleRecoveredWorkers();
          delegationOps.wakeOwedCoordinators();
          delegationOps.resumeQueuedWorkers();
        }).pipe(Effect.andThen(threadResume.resumeInterruptedThreads())),
      askParentByDelegation: bounceOps.askParentByDelegation,
      listDelegationQuestionsById: bounceOps.listDelegationQuestionsById,
    });
  });

export const layer = (options: AgentServiceOptions = DEFAULT_OPTIONS) =>
  Layer.effect(AgentService, makeAgentService(options));
