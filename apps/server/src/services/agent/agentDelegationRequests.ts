import type { Database } from "bun:sqlite";
import type {
  Agent,
  CreateThreadDelegationInput,
  DelegateAgentTaskInput,
  Project,
} from "@scuttle/contracts";
import type { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as GitService from "../GitService.ts";
import type * as ProjectService from "../ProjectService.ts";
import { refreshLocalThreadBranch } from "../threadLocationUpdate.ts";
import { readThreadById } from "../threadStore.ts";
import { findCrewmate } from "./agentCrew.ts";
import type { DelegationRequest } from "./agentDelegationCore.ts";
import type { DelegationCaller } from "./agentServiceTypes.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import { readDelegationByChildThreadId } from "./agentWorkStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";

/** Fills in what a dispatch leaves out from the agent or thread that makes it. */
export const makeDelegationRequests = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly git: GitService.GitService["Service"];
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
}) => {
  const { db, eventBus, projects, git, requireAgent } = deps;

  const getProject = (projectId: Project["id"]) =>
    projects
      .get(projectId)
      .pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

  const workerThreadOf = (agentId: AgentId, threadId: ThreadId | undefined) =>
    threadId !== undefined && readDelegationByChildThreadId(db, threadId)?.agentId === agentId
      ? readThreadById(db, threadId)
      : null;

  /** The project a shared worktree lives in, when the dispatch leaves its project out. */
  const sharedOwnerProjectId = (
    parentThreadId: ThreadId,
    shareWorktreeWith: string | undefined,
  ): Project["id"] | undefined => {
    const target = shareWorktreeWith?.trim();
    if (!target) return undefined;
    const isSelf = target.toLowerCase() === "self";
    const crewmate = isSelf
      ? null
      : findCrewmate(db, parentThreadId, target, { allowProjectMismatch: true });
    if (crewmate?.kind === "missing") return undefined;
    const ownerThreadId = crewmate ? crewmate.delegation.childThreadId : parentThreadId;
    return readThreadById(db, ownerThreadId)?.projectId;
  };

  const agentRequest = Effect.fn("AgentService.agentDelegationRequest")(function* (
    agentId: AgentId,
    input: DelegateAgentTaskInput,
    caller?: DelegationCaller,
  ) {
    const agent = yield* requireAgent(agentId);
    const worker = workerThreadOf(agentId, caller?.callerThreadId);
    const parentThreadId = worker?.id ?? agent.primaryThreadId;
    const project = yield* getProject(
      input.projectId ??
        sharedOwnerProjectId(parentThreadId, input.shareWorktreeWith) ??
        agent.projectId,
    );
    if (!worker && project.id === agent.projectId)
      yield* refreshLocalThreadBranch({ db, eventBus, git, projects }, agent.primaryThreadId).pipe(
        Effect.mapError(
          (err) => new AgentServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

    return {
      ...input,
      ...caller,
      requireBase: Boolean(input.branch?.trim()),
      ...(worker
        ? {
            fallbackSelection: worker.modelSelection,
            ...(worker.projectId === project.id ? { branch: input.branch ?? worker.branch } : {}),
          }
        : {}),
      parentThreadId,
      project,
      agent,
    } satisfies DelegationRequest & Partial<DelegationCaller>;
  });

  const threadRequest = Effect.fn("AgentService.threadDelegationRequest")(function* (
    parentThreadId: ThreadId,
    input: CreateThreadDelegationInput,
    caller?: DelegationCaller,
  ) {
    const parentThread = readThreadById(db, parentThreadId);
    if (!parentThread) return yield* notFound("Thread", parentThreadId);
    const project = yield* getProject(
      input.projectId ??
        sharedOwnerProjectId(parentThread.id, input.shareWorktreeWith) ??
        parentThread.projectId,
    );
    return {
      ...input,
      ...caller,
      requireBase: Boolean(input.branch?.trim()),
      parentThreadId: parentThread.id,
      project,
      agent: readAgentByPrimaryThreadId(db, parentThread.id),
      fallbackSelection: parentThread.modelSelection,
      role: input.role ?? "workhorse",
      kind: input.kind ?? "task",
      ...(project.id === parentThread.projectId
        ? { branch: input.branch ?? parentThread.branch }
        : {}),
    } satisfies DelegationRequest & Partial<DelegationCaller>;
  });

  return { agentRequest, threadRequest };
};
