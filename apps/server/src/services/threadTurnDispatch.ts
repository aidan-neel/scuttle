import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  CreateThreadInput,
  EnvironmentBinding,
  ProviderConfig,
  SendTurnInput,
  Thread,
  ThreadAttachment,
  ThreadStatus,
  ThreadTurn,
  TurnOrigin,
} from "@scuttle/contracts";
import { type ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { helperModelEnv } from "../providers/claudeEnv.ts";
import type { HarnessTurnInput } from "../providers/types.ts";
import { ingestAssistantImages } from "./assistantImageIngest.ts";
import type { AttachmentService } from "./AttachmentService.ts";
import { wrapPromptForThread } from "./agent/agentContext.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import { agentDeviceEnv } from "./device/agentDeviceEnv.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import { listEnabledExternalMcpServers } from "./ExternalMcpService.ts";
import { remoteTurnBlockReason } from "./environment/remoteTurnGuard.ts";
import type * as EventBus from "./EventBus.ts";
import type * as GitService from "./GitService.ts";
import type { IssueMcpTokenInput, McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import { listsQuestionTool } from "../mcp/sessionTools.ts";
import type { LiveTracker } from "./live/liveTracker.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import type * as ProjectService from "./ProjectService.ts";
import type * as ProviderService from "./ProviderService.ts";
import { listCheckpointsByThread } from "./threadCheckpointStore.ts";
import { maybeRolloverThreadSession } from "./threadCompaction.ts";
import {
  type ClaimQueuedTurn,
  drainNextQueuedTurn,
  queueRetryFirst,
  type QueueDrainOutcome,
  startingTurn,
  type SupersedeRun,
  turnStartError,
} from "./threadQueueDispatch.ts";
import type {
  AfterPendingMove,
  PendingMoveOutcome,
} from "./environment/pendingEnvironmentMovePlan.ts";
import type { SessionRollovers } from "./sessionRollover.ts";
import { makeThreadTurnBoundary, type ThreadTurnBoundary } from "./threadTurnBoundary.ts";
import { peekRepoContext, warmRepoContext } from "./contextScan/RepoContextScanService.ts";
import { activeSkillsRoot } from "./skillSettings.ts";
import { prepareThreadForTurn } from "./threadLocationUpdate.ts";
import { insertThreadWithProject } from "./threadInsert.ts";
import { measurePreTurnBudget } from "./turnContextBudget.ts";
import { resolveTurnAttachments } from "./turnRunInput.ts";
import type * as WorktreeService from "./WorktreeService.ts";
import {
  deriveThreadInputTitle,
  formatPromptWithAttachments,
  insertTurnRow,
  nextTurnSeq,
  readSessionModelSelection,
  readThreadById,
} from "./threadStore.ts";
export { askUserOnThread, resolvePendingApproval } from "./threadApprovals.ts";
import {
  type ActiveRun,
  launchTurnExecution,
  type PendingApprovalResolver,
  type TurnRunnerDeps,
} from "./turnRunner.ts";

const ATTACHMENT_ONLY_PROMPT = "(This message has no text, only the attachments.)";

const mcpRegistryByApiRef = new WeakMap<{ readonly url: string }, McpSessionRegistry>();
const mcpRegistryByRunner = new WeakMap<TurnRunnerDeps, McpSessionRegistry>();

export const registerMcpSessionRegistry = (
  apiBaseUrlRef: { readonly url: string },
  registry: McpSessionRegistry,
): void => {
  mcpRegistryByApiRef.set(apiBaseUrlRef, registry);
};

const scuttleMcpServer = (
  registry: McpSessionRegistry | undefined,
  apiBaseUrl: string,
  claims: IssueMcpTokenInput,
): HarnessTurnInput["mcpServer"] =>
  registry
    ? {
        url: `${apiBaseUrl.replace(/\/+$/, "")}/mcp`,
        authorizationHeader: registry.issueToken(claims).authorizationHeader,
        threadId: claims.threadId,
        offersQuestionTool: listsQuestionTool(claims),
      }
    : undefined;

/** The Scuttle MCP server a turn outside the runner uses, when the server registered one. */
export const scuttleMcpServerFor = (
  apiBaseUrlRef: { readonly url: string },
  claims: IssueMcpTokenInput,
): HarnessTurnInput["mcpServer"] =>
  scuttleMcpServer(mcpRegistryByApiRef.get(apiBaseUrlRef), apiBaseUrlRef.url, claims);

/** Writes what the turn's start needs. `launch` runs it, once the caller has committed those writes. */
const stageThreadTurn = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly runnerDeps: TurnRunnerDeps;
  readonly thread: Thread;
  readonly startedAt: string;
  readonly prompt: string;
  readonly attachments: ReadonlyArray<ThreadAttachment> | undefined;
  readonly origin: TurnOrigin;
  readonly providerConfig: ProviderConfig;
  readonly apiBaseUrl: string;
  readonly skillsRoot?: string | undefined;
}): {
  readonly turn: ThreadTurn;
  readonly launch: (supersede: SupersedeRun | undefined) => void;
} => {
  const {
    db,
    eventBus,
    runnerDeps,
    thread,
    startedAt,
    prompt,
    origin,
    providerConfig,
    apiBaseUrl,
  } = input;
  const skillsRoot = activeSkillsRoot(db, input.skillsRoot);

  const seq = nextTurnSeq(db, thread.id);
  const attachments = resolveTurnAttachments(db, input.attachments ?? []);
  const turn: ThreadTurn = {
    id: TurnId.make(crypto.randomUUID()),
    threadId: thread.id,
    ...(origin === "user" ? {} : { origin }),
    sessionEpoch: thread.sessionEpoch ?? 0,
    userMessage: prompt,
    assistantMessage: "",
    thinkingText: "",
    status: "running",
    startedAt,
    modelSelection: thread.modelSelection,
    ...(attachments.persisted.length > 0 ? { attachments: attachments.persisted } : {}),
    activities: [],
    approvals: [],
  };

  insertTurnRow(db, seq, turn);

  const wrapped = wrapPromptForThread({
    db,
    thread,
    userPrompt: prompt.trim().length > 0 ? prompt : ATTACHMENT_ONLY_PROMPT,
    apiBaseUrl,
    skillsRoot,
    providerKind: providerConfig.kind,
    userMessage: origin === "user" ? prompt : undefined,
    repoContextScan: peekRepoContext(thread),
  });
  const fullPrompt = formatPromptWithAttachments(wrapped.prompt, attachments.textOnly);
  const freshSessionPrompt = wrapped.freshSessionPrompt
    ? formatPromptWithAttachments(wrapped.freshSessionPrompt, attachments.textOnly)
    : undefined;
  const extraEnv: Record<string, string> = {
    SCUTTLE_API_URL: apiBaseUrl,
    ...omitUndefined({
      SCUTTLE_SKILLS_DIR: skillsRoot || undefined,
      SCUTTLE_AGENT_ID: wrapped.agentId || undefined,
      SCUTTLE_DELEGATION_ID: wrapped.delegationId || undefined,
    }),
    // Read from the delegation so every later turn of the worker keeps the setting.
    ...helperModelEnv(readDelegationByChildThreadId(db, thread.id)?.modelSelection),
    ...agentDeviceEnv(db),
  };
  const externalMcpServers = listEnabledExternalMcpServers(db, thread.projectId);
  const contextBudget = measurePreTurnBudget({
    db,
    thread,
    turnId: turn.id,
    sections: wrapped.sectionTokens,
    prompt,
    textAttachments: attachments.textOnly,
    imageAttachmentCount: attachments.images.length,
    mcpSession: mcpRegistryByRunner.has(runnerDeps)
      ? { agentId: wrapped.agentId, delegationId: wrapped.delegationId }
      : null,
    externalServerCount: externalMcpServers.length,
  });

  const launch = (supersede: SupersedeRun | undefined) => {
    eventBus.publishSync({ kind: "thread.upserted", thread });
    eventBus.publishSync({ kind: "turn.upserted", turn });

    const waitBeforeStart = supersede?.();
    const mcpServer = scuttleMcpServer(mcpRegistryByRunner.get(runnerDeps), apiBaseUrl, {
      threadId: thread.id,
      projectId: thread.projectId,
      ...omitUndefined({
        agentId: wrapped.agentId || undefined,
        delegationId: wrapped.delegationId || undefined,
      }),
      providerId: providerConfig.id,
    });

    launchTurnExecution(runnerDeps, thread, turn, fullPrompt, providerConfig, extraEnv, {
      freshSessionPrompt,
      systemPromptAppend: wrapped.systemPromptAppend,
      resolvedAttachments: attachments.images,
      mcpServer,
      externalMcpServers,
      contextBudget,
      // The user never sees a bounce turn, so results it carries stay due for a visible one.
      pendingEffects:
        origin === "bounce" ? { ...wrapped.pendingEffects, results: [] } : wrapped.pendingEffects,
      waitBeforeStart,
    });
  };
  return { turn, launch };
};

/**
 * Starts a turn, or throws and leaves the thread, its queue, and its running turn as they were.
 * `claim` takes the message off the queue, and `supersede` stops the run this turn replaces.
 */
export const startPreparedTurn = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly runnerDeps: TurnRunnerDeps;
  readonly existing: Thread;
  readonly turnInput: Pick<
    SendTurnInput,
    "prompt" | "attachments" | "modelSelection" | "runtimeMode" | "interactionMode"
  >;
  readonly origin: TurnOrigin;
  readonly providerConfig: ProviderConfig;
  readonly apiBaseUrl: string;
  readonly skillsRoot?: string | undefined;
  readonly claim?: ClaimQueuedTurn | undefined;
  readonly supersede?: SupersedeRun | undefined;
}): ThreadTurn => {
  const { db, existing, turnInput } = input;
  const blocked = remoteTurnBlockReason(readThreadById(db, existing.id) ?? existing);
  if (blocked !== null) throw new Error(blocked);
  const nextSelection = turnInput.modelSelection ?? existing.modelSelection;
  const sessionSelection = readSessionModelSelection(db, existing) ?? existing.modelSelection;
  const selectionChanged =
    nextSelection.providerId !== sessionSelection.providerId ||
    nextSelection.model !== sessionSelection.model;
  const supersededTurnId = input.runnerDeps.activeRuns.get(existing.id)?.turnId;
  if (selectionChanged && supersededTurnId !== undefined) {
    input.runnerDeps.liveTurnBuffer?.flush(supersededTurnId);
  }

  const startedAt = new Date().toISOString();
  const status: ThreadStatus = { kind: "running", startedAt, phase: "thinking" };
  const staged = db.transaction(() => {
    input.claim?.();
    const { thread: rolledThread, rolledOver } = maybeRolloverThreadSession({
      db,
      thread: existing,
      shouldRollover: selectionChanged,
    });

    db.query(
      `UPDATE threads
       SET provider_id = ?, provider_kind = ?, model = ?, effort = ?, runtime_mode = ?, interaction_mode = ?,
           provider_session_id = ?, status_json = ?, settled_at = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextSelection.providerId,
      nextSelection.providerKind,
      nextSelection.model,
      nextSelection.effort ?? null,
      turnInput.runtimeMode ?? rolledThread.runtimeMode,
      turnInput.interactionMode ?? rolledThread.interactionMode,
      rolledOver || selectionChanged ? null : (rolledThread.providerSessionId ?? null),
      JSON.stringify(status),
      startedAt,
      existing.id,
    );

    return stageThreadTurn({
      db,
      eventBus: input.eventBus,
      runnerDeps: input.runnerDeps,
      thread: readThreadById(db, existing.id) ?? rolledThread,
      startedAt,
      prompt: turnInput.prompt,
      attachments: turnInput.attachments,
      origin: input.origin,
      providerConfig: input.providerConfig,
      apiBaseUrl: input.apiBaseUrl,
      skillsRoot: input.skillsRoot,
    });
  })();

  staged.launch(input.supersede);
  return staged.turn;
};

export const buildTurnRunnerDeps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly activeRuns: Map<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly recordLiveOutput: LiveTracker["recordOutput"];
  readonly checkpointService: CheckpointService.CheckpointService["Service"];
  readonly attachments: AttachmentService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly providers: ProviderService.ProviderService["Service"];
  readonly deletingThreads: ReadonlySet<string>;
  readonly apiBaseUrlRef: { readonly url: string };
  readonly skillsRoot?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly maxTurnMs: number | null;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly isDisposed: () => boolean;
  /** Applies the thread's waiting machine move. The caller holds the thread's turn boundary. */
  readonly applyPendingEnvironmentMove?: (
    threadId: ThreadId,
    after: AfterPendingMove,
  ) => Promise<PendingMoveOutcome>;
  readonly rollovers?: Pick<
    SessionRollovers,
    "afterTurnSettled" | "afterTurnFailed" | "inProgress"
  >;
}): {
  readonly runnerDeps: TurnRunnerDeps;
  readonly drainQueue: (threadId: ThreadId, queuedId?: string) => Promise<QueueDrainOutcome>;
  readonly boundary: ThreadTurnBoundary;
} => {
  const keepQueued = (threadId: ThreadId) => (error: unknown) =>
    Effect.runFork(
      Effect.logWarning(
        `Kept the queued message on thread ${threadId}. ${turnStartError(error).detail}`,
      ),
    );
  const boundary = makeThreadTurnBoundary((threadId) => {
    void drainQueue(threadId).catch(keepQueued(threadId));
  });
  const applyPendingMove = async (
    threadId: ThreadId,
    after: AfterPendingMove,
  ): Promise<PendingMoveOutcome> =>
    (await deps.applyPendingEnvironmentMove?.(threadId, after)) ?? { kind: "none" };

  const drainQueue = (threadId: ThreadId, queuedId?: string) =>
    boundary.run(threadId, async (): Promise<QueueDrainOutcome> => {
      await deps.rollovers?.inProgress(threadId);
      const move = await applyPendingMove(threadId, "drain");
      if (move.kind === "rejected") return { kind: "blocked", detail: move.detail };
      if (move.kind === "retrying") return { kind: "idle" };

      return drainNextQueuedTurn({
        db: deps.db,
        eventBus: deps.eventBus,
        activeRuns: deps.activeRuns,
        updateThreadStatus: deps.updateThreadStatus,
        providers: deps.providers,
        threadId,
        queuedId,
        isClosed: () => deps.isDisposed() || deps.deletingThreads.has(threadId),
        prepareThread: (thread) => Effect.runPromise(prepareThreadForTurn(deps, thread)),
        startTurn: (existing, turnInput, providerConfig, claim) =>
          startPreparedTurn({
            db: deps.db,
            eventBus: deps.eventBus,
            runnerDeps,
            existing,
            turnInput,
            claim,
            origin: turnInput.origin ?? "user",
            providerConfig,
            apiBaseUrl: deps.apiBaseUrlRef.url,
            skillsRoot: deps.skillsRoot,
          }),
      });
    });

  const runnerDeps: TurnRunnerDeps = {
    db: deps.db,
    eventBus: deps.eventBus,
    activeRuns: deps.activeRuns,
    pendingApprovals: deps.pendingApprovals,
    liveTurnBuffer: deps.liveTurnBuffer,
    recordLiveOutput: deps.recordLiveOutput,
    checkpointService: deps.checkpointService,
    ingestImages: (input) =>
      Effect.runPromise(ingestAssistantImages(input, deps.attachments.saveUpload)),
    onTurnSettled: (threadId, status) => {
      void deps.rollovers?.afterTurnSettled(threadId, status);
      void drainQueue(threadId).catch(keepQueued(threadId));
    },
    onTurnFailed: (threadId, turn) => {
      const recovery = deps.rollovers?.afterTurnFailed(threadId, turn) ?? Promise.resolve(false);
      void recovery.then((recovered) => {
        if (deps.isDisposed()) return;
        if (!recovered) {
          void boundary.run(threadId, () => applyPendingMove(threadId, "hold"));
          return;
        }

        queueRetryFirst({ db: deps.db, eventBus: deps.eventBus, threadId, turn });
        void drainQueue(threadId);
      });
    },
    updateThreadStatus: deps.updateThreadStatus,
    onProjectActivity: (thread, summary) => {
      if (!deps.isDisposed()) {
        void Effect.runPromise(deps.projects.touchActivity(thread.projectId, summary));
      }
    },
    maxTurnMs: deps.maxTurnMs,
    dataDir: deps.dataDir,
    isDisposed: deps.isDisposed,
  };

  const mcpRegistry = mcpRegistryByApiRef.get(deps.apiBaseUrlRef);
  if (mcpRegistry) mcpRegistryByRunner.set(runnerDeps, mcpRegistry);
  return { runnerDeps, drainQueue, boundary };
};

export const createThreadAndStartTurn = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly runnerDeps: TurnRunnerDeps;
  readonly input: CreateThreadInput;
  readonly environment: EnvironmentBinding | null | undefined;
  readonly providerConfig: ProviderConfig;
  readonly apiBaseUrl: string;
  readonly skillsRoot?: string | undefined;
}) =>
  insertThreadWithProject({
    db: deps.db,
    eventBus: deps.eventBus,
    worktrees: deps.worktrees,
    projects: deps.projects,
    input: {
      projectId: deps.input.projectId,
      title: deriveThreadInputTitle(deps.input.prompt, deps.input.title),
      runtime: deps.input.runtime,
      branch: deps.input.branch,
      modelSelection: deps.input.modelSelection,
      runtimeMode: deps.input.runtimeMode,
      interactionMode: deps.input.interactionMode,
      setupWorktree: true,
      headBranch: deps.input.worktreeBranch,
      worktreePath: deps.input.worktreePath,
      startFromOrigin: deps.input.startFromOrigin,
      environment: deps.environment,
      initialStatus: { kind: "running", startedAt: new Date().toISOString(), phase: "thinking" },
    },
  }).pipe(
    Effect.tap(warmRepoContext),
    Effect.flatMap((thread) =>
      startingTurn(() =>
        startPreparedTurn({
          db: deps.db,
          eventBus: deps.eventBus,
          runnerDeps: deps.runnerDeps,
          existing: thread,
          turnInput: {
            prompt: deps.input.prompt,
            ...omitUndefined({ attachments: deps.input.attachments }),
          },
          origin: "user",
          providerConfig: deps.providerConfig,
          apiBaseUrl: deps.apiBaseUrl,
          skillsRoot: deps.skillsRoot,
        }),
      ).pipe(
        Effect.mapError((error) => error.detail),
        Effect.tapError((message) =>
          Effect.sync(() =>
            deps.runnerDeps.updateThreadStatus(thread.id, { kind: "error", message }),
          ),
        ),
        Effect.map((turn) => ({
          thread: readThreadById(deps.db, thread.id) ?? thread,
          turns: [turn],
          checkpoints: listCheckpointsByThread(deps.db, thread.id),
          queuedTurns: [],
          visualizations: [],
        })),
      ),
    ),
  );
