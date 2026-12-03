import type { Database } from "bun:sqlite";
import type {
  CreateThreadInput,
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
import type { HarnessTurnInput, ResolvedAttachment } from "../providers/types.ts";
import { ingestAssistantImages } from "./assistantImageIngest.ts";
import { type AttachmentService, tryReadStoredAttachment } from "./AttachmentService.ts";
import { wrapPromptForThread } from "./agent/agentContext.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import { listEnabledExternalMcpServers } from "./ExternalMcpService.ts";
import type * as EventBus from "./EventBus.ts";
import type * as GitService from "./GitService.ts";
import type { IssueMcpTokenInput, McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import type * as ModelPerformanceService from "./ModelPerformanceService.ts";
import type * as ProjectService from "./ProjectService.ts";
import type * as ProviderService from "./ProviderService.ts";
import { listCheckpointsByThread } from "./threadCheckpointStore.ts";
import { maybeRolloverThreadSession } from "./threadCompaction.ts";
import {
  type ClaimQueuedTurn,
  drainNextQueuedTurn,
  type QueueDrainOutcome,
  startingTurn,
  type SupersedeRun,
  turnStartError,
} from "./threadQueueDispatch.ts";
import type { SessionRollovers } from "./sessionRollover.ts";
import { applyPendingThreadLocation } from "./threadLocationUpdate.ts";
import { createThreadWithLocation } from "./threadRuntime.ts";
import type * as WorktreeService from "./WorktreeService.ts";
import {
  deriveThreadInputTitle,
  formatPromptWithAttachments,
  insertTurnRow,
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
    skillsRoot,
  } = input;

  const seq =
    db
      .query<{ next_seq: number }, [string]>(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM turns WHERE thread_id = ?",
      )
      .get(thread.id)?.next_seq ?? 1;

  const resolvedAttachments: ResolvedAttachment[] = [];
  const resolvedIds = new Set<string>();
  const persistedAttachments: ThreadAttachment[] = [];
  for (const att of input.attachments ?? []) {
    const resolved = att.id !== undefined ? tryReadStoredAttachment(db, att.id) : null;
    if (resolved) {
      resolvedAttachments.push(resolved);
      resolvedIds.add(resolved.id);
      persistedAttachments.push({
        id: resolved.id,
        kind: "image",
        name: resolved.name,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.bytes.byteLength,
      });
    } else if (att.id !== undefined) {
      persistedAttachments.push({
        name: att.name,
        ...(att.mimeType ? { mimeType: att.mimeType } : {}),
      });
    } else {
      persistedAttachments.push(att);
    }
  }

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
    ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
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
    ...(origin === "user" ? { userMessage: prompt } : {}),
  });
  const textAttachments = persistedAttachments.filter(
    (att) => !(att.id !== undefined && resolvedIds.has(att.id)),
  );
  const fullPrompt = formatPromptWithAttachments(wrapped.prompt, textAttachments);
  const freshSessionPrompt = wrapped.freshSessionPrompt
    ? formatPromptWithAttachments(wrapped.freshSessionPrompt, textAttachments)
    : undefined;
  const extraEnv: Record<string, string> = {
    SCUTTLE_API_URL: apiBaseUrl,
    ...(skillsRoot ? { SCUTTLE_SKILLS_DIR: skillsRoot } : {}),
    ...(wrapped.agentId ? { SCUTTLE_AGENT_ID: wrapped.agentId } : {}),
    ...(wrapped.delegationId ? { SCUTTLE_DELEGATION_ID: wrapped.delegationId } : {}),
    // Read from the delegation so every later turn of the worker keeps the setting.
    ...helperModelEnv(readDelegationByChildThreadId(db, thread.id)?.modelSelection),
  };
  const externalMcpServers = listEnabledExternalMcpServers(db, thread.projectId);

  const launch = (supersede: SupersedeRun | undefined) => {
    eventBus.publishSync({ kind: "thread.upserted", thread });
    eventBus.publishSync({ kind: "turn.upserted", turn });
    const waitBeforeStart = supersede?.();
    const mcpServer = scuttleMcpServer(mcpRegistryByRunner.get(runnerDeps), apiBaseUrl, {
      threadId: thread.id,
      projectId: thread.projectId,
      ...(wrapped.agentId ? { agentId: wrapped.agentId } : {}),
      ...(wrapped.delegationId ? { delegationId: wrapped.delegationId } : {}),
      providerId: providerConfig.id,
    });
    launchTurnExecution(runnerDeps, thread, turn, fullPrompt, providerConfig, extraEnv, {
      ...(freshSessionPrompt !== undefined ? { freshSessionPrompt } : {}),
      ...(wrapped.systemPromptAppend !== undefined
        ? { systemPromptAppend: wrapped.systemPromptAppend }
        : {}),
      ...(wrapped.freshSystemPromptAppend !== undefined
        ? { freshSystemPromptAppend: wrapped.freshSystemPromptAppend }
        : {}),
      ...(persistedAttachments.length > 0 ? { attachments: persistedAttachments } : {}),
      ...(resolvedAttachments.length > 0 ? { resolvedAttachments } : {}),
      ...(mcpServer !== undefined ? { mcpServer } : {}),
      ...(externalMcpServers.length > 0 ? { externalMcpServers } : {}),
      ...(wrapped.agentId !== undefined ? { agentId: wrapped.agentId } : {}),
      // The user never sees a bounce turn, so results it carries stay due for a visible one.
      pendingEffects:
        origin === "bounce" ? { ...wrapped.pendingEffects, results: [] } : wrapped.pendingEffects,
      ...(waitBeforeStart !== undefined ? { waitBeforeStart } : {}),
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

export const insertThreadWithProject = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly input: {
    readonly projectId: CreateThreadInput["projectId"];
    readonly title: string;
    readonly runtime: CreateThreadInput["runtime"];
    readonly branch: string;
    readonly modelSelection: CreateThreadInput["modelSelection"];
    readonly runtimeMode?: CreateThreadInput["runtimeMode"];
    readonly interactionMode?: CreateThreadInput["interactionMode"];
    readonly setupWorktree?: boolean;
    readonly headBranch?: string | undefined;
    readonly worktreePath?: string | undefined;
    readonly startFromOrigin?: boolean | undefined;
    readonly initialStatus: ThreadStatus;
  };
}) =>
  deps.projects.get(deps.input.projectId).pipe(
    Effect.mapError((err) => err.message),
    Effect.flatMap((project) =>
      createThreadWithLocation({
        db: deps.db,
        eventBus: deps.eventBus,
        worktrees: deps.worktrees,
        project,
        ...deps.input,
      }),
    ),
  );

export const buildTurnRunnerDeps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly activeRuns: Map<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly checkpointService: CheckpointService.CheckpointService["Service"];
  readonly perfService: ModelPerformanceService.ModelPerformanceService["Service"];
  readonly attachments: AttachmentService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly providers: ProviderService.ProviderService["Service"];
  readonly deletingThreads: ReadonlySet<string>;
  readonly apiBaseUrlRef: { readonly url: string };
  readonly skillsRoot?: string | undefined;
  readonly maxTurnMs: number | null;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly isDisposed: () => boolean;
  readonly rollovers?: Pick<SessionRollovers, "afterTurnSettled" | "inProgress">;
}): {
  readonly runnerDeps: TurnRunnerDeps;
  readonly drainQueue: (threadId: ThreadId, queuedId?: string) => Promise<QueueDrainOutcome>;
  readonly isDrainingQueue: (threadId: ThreadId) => boolean;
} => {
  const draining = new Set<ThreadId>();
  const drainQueue = (threadId: ThreadId, queuedId?: string) => {
    draining.add(threadId);
    const rolling = deps.rollovers?.inProgress(threadId) ?? Promise.resolve();
    return rolling
      .then(() =>
        drainNextQueuedTurn({
          db: deps.db,
          eventBus: deps.eventBus,
          activeRuns: deps.activeRuns,
          updateThreadStatus: deps.updateThreadStatus,
          providers: deps.providers,
          threadId,
          queuedId,
          isClosed: () => deps.isDisposed() || deps.deletingThreads.has(threadId),
          prepareThread: (thread) => Effect.runPromise(applyPendingThreadLocation(deps, thread)),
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
        }),
      )
      .finally(() => draining.delete(threadId));
  };
  const runnerDeps: TurnRunnerDeps = {
    db: deps.db,
    eventBus: deps.eventBus,
    activeRuns: deps.activeRuns,
    pendingApprovals: deps.pendingApprovals,
    liveTurnBuffer: deps.liveTurnBuffer,
    checkpointService: deps.checkpointService,
    recordPerformance: (input) =>
      deps.perfService.isTrackingEnabledSync()
        ? Effect.runPromise(deps.perfService.recordMeasuredRun(input)).catch(() => null)
        : Promise.resolve(null),
    ingestImages: (input) =>
      Effect.runPromise(ingestAssistantImages(input, deps.attachments.saveUpload)),
    onTurnSettled: (threadId, status) => {
      void deps.rollovers?.afterTurnSettled(threadId, status);
      void drainQueue(threadId).catch((error: unknown) =>
        Effect.runFork(
          Effect.logWarning(
            `Kept the queued message on thread ${threadId}. ${turnStartError(error).detail}`,
          ),
        ),
      );
    },
    updateThreadStatus: deps.updateThreadStatus,
    onProjectActivity: (thread, summary) => {
      if (!deps.isDisposed()) {
        void Effect.runPromise(deps.projects.touchActivity(thread.projectId, summary));
      }
    },
    maxTurnMs: deps.maxTurnMs,
    isDisposed: deps.isDisposed,
  };
  const mcpRegistry = mcpRegistryByApiRef.get(deps.apiBaseUrlRef);
  if (mcpRegistry) mcpRegistryByRunner.set(runnerDeps, mcpRegistry);
  return { runnerDeps, drainQueue, isDrainingQueue: (threadId) => draining.has(threadId) };
};

export const createThreadAndStartTurn = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly runnerDeps: TurnRunnerDeps;
  readonly input: CreateThreadInput;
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
      worktreePath: deps.input.worktreePath,
      startFromOrigin: deps.input.startFromOrigin,
      initialStatus: { kind: "running", startedAt: new Date().toISOString(), phase: "thinking" },
    },
  }).pipe(
    Effect.flatMap((thread) =>
      startingTurn(() =>
        startPreparedTurn({
          db: deps.db,
          eventBus: deps.eventBus,
          runnerDeps: deps.runnerDeps,
          existing: thread,
          turnInput: {
            prompt: deps.input.prompt,
            ...(deps.input.attachments !== undefined
              ? { attachments: deps.input.attachments }
              : {}),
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
