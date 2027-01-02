import { continuationState } from "../services/agentMessageSteer.ts";
import type { Database } from "bun:sqlite";
import {
  type CreateThreadInput,
  type PromoteThreadToAgentInput,
  type PromoteThreadToAgentResult,
  type Project,
  type SendTurnResult,
  stricterRuntimeMode,
  type Thread,
} from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import { ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readCallerProviderKind } from "../services/antigravityOrchestration.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import type { PromotionCaller } from "../services/agent/agentPromoteOps.ts";
import type * as EventBus from "../services/EventBus.ts";
import type * as ProjectService from "../services/ProjectService.ts";
import type * as ThreadService from "../services/ThreadService.ts";
import { clearThreadContext } from "../services/threadCompaction.ts";
import { searchThreadsInDb } from "../services/threadSearch.ts";
import { readThreadById } from "../services/threadStore.ts";
import { readTurnFinalReport } from "../services/turnQueries.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import {
  type InterruptArgs,
  type LaunchArgs,
  type PromoteArgs,
  OutputSchema,
  type SearchArgs,
  type SendArgs,
  type WaitArgs,
  type WorkspaceStrategy,
} from "./threadOrchestrationArgs.ts";
import {
  claimOutputRequest,
  insertOutputRequest,
  oncePerClientRequest,
  withOutputInstructions,
  readTurnOutput,
  saveOutput,
  validateAgainstJsonSchema,
} from "./threadOrchestrationStore.ts";

const DEFAULT_WAIT_MS = 30_000;
const RESTART_SETTLE_MS = 10_000;
const FINAL_TEXT_LIMIT = 20_000;

export interface ThreadOrchestrationDeps {
  readonly db: Database;
  readonly threads: Pick<
    ThreadService.ThreadService["Service"],
    "create" | "createIdle" | "dispatchTurn" | "interrupt"
  >;
  readonly projects: Pick<ProjectService.ProjectService["Service"], "get" | "ensureScratch">;
  readonly subscribe: EventBus.EventBus["Service"]["subscribe"];
  readonly currentBranch: (path: string) => Promise<string | null>;
  readonly promoteThread: (
    threadId: ThreadId,
    input: PromoteThreadToAgentInput,
    caller: PromotionCaller,
  ) => Promise<PromoteThreadToAgentResult>;
}

const run = Effect.runPromise;

const isBusy = (thread: Thread) => isThreadBusy(thread.status);

const linkFor = (thread: Pick<Thread, "id" | "title">) => formatThreadLink(thread.title, thread.id);

const requireThread = (db: Database, threadId: string): Thread => {
  const thread = readThreadById(db, threadId);
  if (!thread)
    throw new Error(`Thread "${threadId}" was not found. List threads with scuttle_thread_list.`);
  return thread;
};

const requireOtherThread = (db: Database, session: McpSessionContext, threadId: string) => {
  if (threadId === session.threadId) {
    throw new Error("This tool acts on another thread. Pass a threadId other than your own.");
  }
  return requireThread(db, threadId);
};

interface TurnRow {
  readonly id: string;
  readonly status: string;
  readonly assistant_message: string;
}

const readTurnRow = (db: Database, threadId: string, turnId: string | undefined) =>
  turnId === undefined
    ? db
        .query<TurnRow, [string]>(
          "SELECT id, status, assistant_message FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
        )
        .get(threadId)
    : db
        .query<TurnRow, [string, string]>(
          "SELECT id, status, assistant_message FROM turns WHERE thread_id = ? AND id = ?",
        )
        .get(threadId, turnId);

const runningTurnId = (db: Database, threadId: string) =>
  db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM turns WHERE thread_id = ? AND status = 'running' ORDER BY seq DESC LIMIT 1",
    )
    .get(threadId)?.id ?? null;

/** Resolves once `settled` holds for the thread, checking on every event about it, or at the deadline. */
const waitForThread = (
  deps: ThreadOrchestrationDeps,
  threadId: string,
  settled: () => boolean,
  timeoutMs: number,
): Promise<boolean> => {
  if (settled()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (value: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(value);
    };
    const timer = setTimeout(() => finish(settled()), timeoutMs);
    const unsubscribe = deps.subscribe((event) => {
      const about =
        (event.kind === "thread.upserted" && event.thread.id === threadId) ||
        (event.kind === "turn.upserted" && event.turn.threadId === threadId);
      if (about && settled()) finish(true);
    });
  });
};

export const resetThreadSession = (db: Database, threadId: string): void => {
  const thread = readThreadById(db, threadId);
  if (thread) clearThreadContext({ db, thread });
};

const resolveProject = async (
  deps: ThreadOrchestrationDeps,
  session: McpSessionContext,
  input: LaunchArgs,
): Promise<Project> => {
  if (input.scratch === true) {
    if (input.projectId !== undefined || input.workspaceStrategy !== undefined) {
      throw new Error(
        "`scratch` starts a thread with no project. Drop `projectId` and `workspaceStrategy`.",
      );
    }
    return await run(deps.projects.ensureScratch({}));
  }
  return await run(deps.projects.get(ProjectId.make(input.projectId ?? session.projectId)));
};

const resolveLocation = async (
  deps: ThreadOrchestrationDeps,
  project: Project,
  strategy: WorkspaceStrategy,
): Promise<Pick<CreateThreadInput, "runtime" | "branch" | "worktreePath" | "startFromOrigin">> => {
  switch (strategy.kind) {
    case "root":
      return {
        runtime: "local",
        branch: (await deps.currentBranch(project.path)) ?? project.defaultBranch,
      };
    case "worktree":
      return {
        runtime: "worktree",
        branch: strategy.baseRef ?? project.defaultBranch,
        ...omitUndefined({ startFromOrigin: strategy.startFromOrigin }),
      };
    case "existing_worktree":
      return {
        runtime: "worktree",
        branch: (await deps.currentBranch(strategy.worktreePath)) ?? project.defaultBranch,
        worktreePath: strategy.worktreePath,
      };
  }
};

export const launchThread = (
  deps: ThreadOrchestrationDeps,
  session: McpSessionContext,
  input: LaunchArgs,
) =>
  oncePerClientRequest(
    deps.db,
    {
      tool: "launch",
      callerThreadId: session.threadId,
      ...omitUndefined({ clientRequestId: input.clientRequestId }),
    },
    async () => {
      const message = input.message?.trim() ?? "";
      if (input.outputSchema !== undefined && message.length === 0) {
        throw new Error("`outputSchema` needs a `message` for the thread to answer.");
      }

      const caller = readThreadById(deps.db, session.threadId);
      const modelSelection = input.modelSelection ?? caller?.modelSelection;
      if (modelSelection === undefined) {
        throw new Error("Pass `modelSelection`; there is no calling thread to inherit one from.");
      }
      const requestedMode = input.runtimeMode ?? caller?.runtimeMode ?? "full-access";
      const runtimeMode = caller
        ? stricterRuntimeMode(requestedMode, caller.runtimeMode)
        : requestedMode;
      const project = await resolveProject(deps, session, input);
      const location = await resolveLocation(
        deps,
        project,
        input.workspaceStrategy ?? { kind: "root" },
      );
      const shared = {
        projectId: project.id,
        modelSelection,
        runtimeMode,
        ...omitUndefined({ interactionMode: input.interactionMode }),
      };

      if (message.length === 0) {
        const thread = await run(
          deps.threads.createIdle({
            ...shared,
            ...location,
            title: input.title ?? "New thread",
            setupWorktree: location.runtime === "worktree",
          }),
        );
        return {
          threadId: thread.id,
          link: linkFor(thread),
          projectId: project.id,
          modelSelection,
          turnId: null,
          status: thread.status.kind,
        };
      }

      const prompt = withOutputInstructions(message, input.outputSchema);
      const detail = await run(
        deps.threads.create({
          ...shared,
          ...location,
          prompt,
          ...omitUndefined({ title: input.title }),
        }),
      );
      const turnId = detail.turns.at(-1)?.id ?? null;
      if (input.outputSchema !== undefined) {
        insertOutputRequest(deps.db, {
          threadId: detail.thread.id,
          turnId,
          outputSchema: input.outputSchema,
        });
      }
      return {
        threadId: detail.thread.id,
        link: linkFor(detail.thread),
        projectId: project.id,
        modelSelection,
        turnId,
        status: detail.thread.status.kind,
      };
    },
  );

const deliveryOf = (result: SendTurnResult, restarted: boolean) => {
  if (result.kind === "queued")
    return { delivery: "queued", queuedTurnId: result.queuedTurn.id } as const;
  const delivery = restarted && result.kind === "started" ? "restarted" : result.kind;
  return { delivery, turnId: result.turn.id } as const;
};

export const sendToThread = (
  deps: ThreadOrchestrationDeps,
  session: McpSessionContext,
  input: SendArgs,
) =>
  oncePerClientRequest(
    deps.db,
    {
      tool: "send",
      callerThreadId: session.threadId,
      ...omitUndefined({ clientRequestId: input.clientRequestId }),
    },
    async () => {
      const mode = input.mode ?? "auto";
      const neverSteers = input.freshContext === true || input.outputSchema !== undefined;
      if (neverSteers && mode === "steer") {
        throw new Error(
          "`freshContext` and `outputSchema` start a new turn and never steer. Use mode 'auto', 'queue', or 'restart'.",
        );
      }

      const target = requireOtherThread(deps.db, session, input.threadId);
      const threadId = ThreadId.make(target.id);
      if (mode === "restart" && isBusy(target)) {
        await run(deps.threads.interrupt(threadId));
        await waitForThread(
          deps,
          target.id,
          () => !isBusy(requireThread(deps.db, target.id)),
          RESTART_SETTLE_MS,
        );
      }

      const busy = isBusy(requireThread(deps.db, target.id));
      if (input.freshContext === true) {
        if (busy) {
          throw new Error(
            "The thread is running, so its context cannot be cleared now. Pass mode 'restart', or wait with scuttle_thread_wait.",
          );
        }
        resetThreadSession(deps.db, target.id);
      }

      const dispatchMode =
        mode === "restart" || (neverSteers && mode === "auto" && busy) ? "queue" : mode;
      const prompt = withOutputInstructions(input.message, input.outputSchema);
      const result = await run(
        deps.threads.dispatchTurn(threadId, { prompt, mode: dispatchMode }, { origin: "agent" }),
      );
      if (input.outputSchema !== undefined) {
        insertOutputRequest(deps.db, {
          threadId: target.id,
          turnId: result.kind === "queued" ? null : result.turn.id,
          outputSchema: input.outputSchema,
        });
      }

      return {
        threadId: target.id,
        link: linkFor(target),
        ...deliveryOf(result, mode === "restart"),
        status: requireThread(deps.db, target.id).status.kind,
      };
    },
  );

export const waitForThreadTurn = async (deps: ThreadOrchestrationDeps, input: WaitArgs) => {
  const target = requireThread(deps.db, input.threadId);
  const tracking = () => continuationState(deps.db, target.id, input.turnId);
  const turnSettled = () => {
    if (tracking().pending) return false;
    const thread = requireThread(deps.db, target.id);
    if (thread.status.kind === "needs-input") return true;
    if (input.turnId === undefined) return !isBusy(thread);
    return readTurnRow(deps.db, target.id, tracking().turnId)?.status !== "running";
  };
  const settled = await waitForThread(
    deps,
    target.id,
    turnSettled,
    input.timeoutMs ?? DEFAULT_WAIT_MS,
  );

  const thread = requireThread(deps.db, target.id);
  const turn = tracking().pending ? null : readTurnRow(deps.db, target.id, tracking().turnId);
  const output = turn ? readTurnOutput(deps.db, turn.id) : ({ kind: "none" } as const);
  const finalText = turn ? (readTurnFinalReport(deps.db, turn.id) ?? turn.assistant_message) : "";

  return {
    threadId: thread.id,
    link: linkFor(thread),
    timedOut: !settled,
    status: thread.status.kind,
    turnId: turn?.id ?? null,
    turnStatus: turn?.status ?? null,
    finalText: finalText.slice(-FINAL_TEXT_LIMIT),
    ...(output.kind === "submitted" ? { output: output.output } : {}),
    ...(output.kind === "pending" ? { outputPending: true } : {}),
  };
};

export const interruptThread = async (
  deps: ThreadOrchestrationDeps,
  session: McpSessionContext,
  input: InterruptArgs,
) => {
  const target = requireOtherThread(deps.db, session, input.threadId);
  if (!isBusy(target))
    return { threadId: target.id, turnId: null, status: "no_active_run" as const };

  const turnId = input.turnId ?? runningTurnId(deps.db, target.id);
  await run(
    deps.threads.interrupt(
      ThreadId.make(target.id),
      turnId === null ? undefined : TurnId.make(turnId),
    ),
  );
  return { threadId: target.id, turnId, status: "interrupt_requested" as const };
};

export const submitOutput = (db: Database, session: McpSessionContext, json: string) => {
  const turnId = runningTurnId(db, session.threadId);
  if (turnId === null) throw new Error("scuttle_submit_output works only during a running turn.");
  const request = claimOutputRequest(db, session.threadId, turnId);
  if (request === null) throw new Error("No structured output was requested for this turn.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new Error(
      `\`json\` is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const outputSchema = Schema.decodeUnknownSync(OutputSchema)(
    JSON.parse(request.output_schema_json),
  );
  const checked = validateAgainstJsonSchema(outputSchema, parsed);
  if (!checked.ok)
    throw new Error(`The output does not match the requested schema: ${checked.error}`);

  saveOutput(db, request.id, parsed);
  return { turnId, accepted: true };
};

export const searchThreads = (db: Database, session: McpSessionContext, input: SearchArgs) => {
  const projectId = input.allProjects === true ? undefined : (input.projectId ?? session.projectId);
  const { matches } = searchThreadsInDb(db, input.query, {
    ...omitUndefined({
      projectId,
      limit: input.limit,
      since: input.since,
      until: input.until,
      source: input.source,
      threadRole: input.threadRole,
      agentId: input.agentId,
      maxMatchesPerThread: input.maxMatchesPerThread,
    }),
  });
  return {
    query: input.query,
    projectId: projectId ?? null,
    matches: matches.map((match) => ({
      threadId: match.threadId,
      title: match.threadTitle,
      projectId: match.projectId,
      projectName: match.projectName,
      branch: match.branch,
      source: match.role,
      ...(match.turnId !== undefined ? { turnId: match.turnId } : {}),
      snippet: match.snippet,
      matchedAt: match.matchedAt,
      link: formatThreadLink(match.threadTitle, match.threadId),
    })),
  };
};

export const promoteThreadToAgent = async (
  deps: ThreadOrchestrationDeps,
  session: McpSessionContext,
  args: PromoteArgs,
) => {
  const target = requireOtherThread(deps.db, session, args.threadId);
  const { threadId: _threadId, ...input } = args;
  const { agent, seededMemories, seedSource } = await deps.promoteThread(
    ThreadId.make(target.id),
    input,
    { providerKind: readCallerProviderKind(deps.db, session) },
  );
  return {
    agentId: agent.id,
    name: agent.name,
    purpose: agent.purpose,
    threadId: agent.primaryThreadId,
    link: linkFor({ id: agent.primaryThreadId, title: agent.name }),
    seedSource,
    seededMemories: seededMemories.map((memory) => ({
      memoryId: memory.id,
      title: memory.title,
      pinned: memory.pinned,
    })),
  };
};
