import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../persistence/Sqlite.ts";
import { formatThreadLink } from "../services/agent/agentLinks.ts";
import { listQuestionsByDelegationId } from "../services/agent/agentWorkStore.ts";
import * as AgentService from "../services/AgentService.ts";
import { EnvironmentDirectory } from "../services/environment/EnvironmentDirectory.ts";
import * as EventBus from "../services/EventBus.ts";
import * as GitService from "../services/GitService.ts";
import * as ProjectService from "../services/ProjectService.ts";
import * as ThreadService from "../services/ThreadService.ts";
import * as ThreadTriage from "../services/threadTriage.ts";
import { readTurnFinalReport } from "../services/turnQueries.ts";
import {
  applyTaskIdentity,
  describeOwner,
  findDel,
  linkedIssueRef,
  listThreadIdentities,
} from "./delegationRows.ts";
import { dispatchEnvironmentMcpTool, ENVIRONMENT_MCP_TOOL_NAMES } from "./environmentMcpTools.ts";
import type { McpExtension } from "./mcpExtensions.ts";
import { makeOwnMoveMessages } from "./ownMoveMessage.ts";
import type { ScuttleMcpDeps } from "./ScuttleMcpServer.ts";
import type { ThreadOrchestrationDeps } from "./threadOrchestrationHandlers.ts";
import {
  dispatchThreadOrchestrationMcpTool,
  THREAD_ORCHESTRATION_MCP_TOOL_NAMES,
} from "./threadOrchestrationMcpTools.ts";
import { buildThreadReadTurns } from "./threadReadView.ts";
import {
  dispatchThreadTriageMcpTool,
  THREAD_TRIAGE_MCP_TOOL_NAMES,
} from "./threadTriageMcpTools.ts";

const run = Effect.runPromise;

export const buildThreadMcpWiring = Effect.gen(function* () {
  const [{ db }, eventBus, threadSvc, triage, projects, git, directory, agents] = yield* Effect.all(
    [
      Sqlite.SqliteDatabase,
      EventBus.EventBus,
      ThreadService.ThreadService,
      ThreadTriage.ThreadTriage,
      ProjectService.ProjectService,
      GitService.GitService,
      EnvironmentDirectory,
      AgentService.AgentService,
    ],
  );

  const orchestration: ThreadOrchestrationDeps = {
    db,
    threads: threadSvc,
    projects,
    subscribe: eventBus.subscribe,
    currentBranch: (path) => run(git.currentBranch(path)),
    promoteThread: (threadId, input, caller) => run(agents.promoteThread(threadId, input, caller)),
  };

  const setMoveMessage = makeOwnMoveMessages(threadSvc);

  const extensions: ReadonlyArray<McpExtension> = [
    [
      THREAD_ORCHESTRATION_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchThreadOrchestrationMcpTool(name, args, session, orchestration),
    ],
    [
      THREAD_TRIAGE_MCP_TOOL_NAMES,
      (name, args, session) => dispatchThreadTriageMcpTool(name, args, session, triage),
    ],
    [
      ENVIRONMENT_MCP_TOOL_NAMES,
      (name, args, session) =>
        dispatchEnvironmentMcpTool(name, args, session, {
          listEnvironments: () => run(directory.list()),
          moveThread: (threadId, input) => run(threadSvc.moveEnvironment(threadId, input)),
          queueMove: (threadId, input) => run(threadSvc.queueEnvironmentMove(threadId, input)),
          setMoveMessage: (threadId, message) => run(setMoveMessage(threadId, message)),
        }),
    ],
  ];

  const handlers = {
    listThreads: async (session, input) => {
      const projectId = input.allProjects ? null : (input.projectId ?? session.projectId);
      const limit = input.limit ?? 20;
      const options = {
        ...(projectId === null || projectId === undefined ? {} : { projectId }),
        limit,
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input.since !== undefined ? { since: input.since } : {}),
        ...(input.until !== undefined ? { until: input.until } : {}),
        ...(input.threadRole !== undefined ? { threadRole: input.threadRole } : {}),
        ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
        ...(input.query !== undefined ? { query: input.query } : {}),
      };
      const page =
        threadSvc.listHistoryPage === undefined
          ? await run(
              threadSvc.listPage({
                ...(options.projectId ? { projectId: options.projectId } : {}),
                limit,
              }),
            ).then((threads) => ({
              threads: threads.map((thread) => ({ ...thread, turnCount: 0 })),
              totalCount: threads.length,
              hasMore: false,
              nextCursor: null,
            }))
          : await run(threadSvc.listHistoryPage(options));
      const identities = listThreadIdentities(
        db,
        page.threads.map((thread) => thread.id),
      );
      return {
        projectId,
        threads: page.threads.map((thread) => {
          const identity = identities.get(thread.id) ?? {
            agentId: null,
            threadRole: "thread" as const,
          };
          const named = applyTaskIdentity(thread, identity);
          return {
            ...named,
            ...describeOwner(identity),
            link: formatThreadLink(named.key ?? named.title, thread.id),
          };
        }),
        totalCount: page.totalCount,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      };
    },
    readThread: async (_session, input) => {
      const compact = input.compact === true;
      const includeActivities = input.includeActivities ?? "none";
      const view = input.view;
      const loadActivities =
        view === "activity"
          ? true
          : view === "messages"
            ? includeActivities === "summary"
            : !compact || includeActivities === "summary";
      const window = await run(
        threadSvc.readTurnWindow(Ids.ThreadId.make(input.threadId), {
          turnLimit: input.turnLimit ?? (compact ? 3 : 10),
          includeActivities: loadActivities,
          ...(input.beforePosition !== undefined ? { beforePosition: input.beforePosition } : {}),
          ...(input.afterPosition !== undefined ? { afterPosition: input.afterPosition } : {}),
          ...(input.turnId !== undefined ? { turnId: input.turnId } : {}),
        }),
      );
      const delegation = findDel(db, undefined, window.thread.id);
      const issue = linkedIssueRef(db, delegation?.agent_id, delegation?.issue_id);
      const positions = new Map(
        window.turns.map((turn, index) => [String(turn.id), turn.position ?? index + 1]),
      );
      const maxCharsPerTurn =
        input.maxCharsPerTurn ?? (input.turnId !== undefined ? 8000 : undefined);

      return {
        threadId: window.thread.id,
        title: delegation?.title ?? window.thread.title,
        status: window.thread.status.kind,
        ...(delegation
          ? {
              delegation: {
                delegationId: delegation.id,
                key: delegation.key,
                status: delegation.status,
                ...(issue ? { issue } : {}),
              },
            }
          : {}),
        totalTurns: window.totalTurns ?? window.turns.length,
        hasMore: window.hasMore ?? false,
        earlierPosition: window.earlierPosition ?? null,
        nextPosition: window.nextPosition ?? null,
        turns: buildThreadReadTurns({
          turns: window.turns,
          questions: delegation ? listQuestionsByDelegationId(db, delegation.id) : [],
          compact,
          includeActivities,
          ...(view !== undefined ? { view } : {}),
          ...(maxCharsPerTurn !== undefined ? { maxCharsPerTurn } : {}),
          ...(input.textOffset !== undefined ? { textOffset: input.textOffset } : {}),
          positions,
          finalReport: (turnId) => readTurnFinalReport(db, turnId),
          toolActivityCounts: window.toolActivityCounts,
        }),
      };
    },
  } satisfies Pick<ScuttleMcpDeps, "listThreads" | "readThread">;

  return { extensions, handlers };
});
