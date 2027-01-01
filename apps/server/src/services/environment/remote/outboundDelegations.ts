import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import { AgentId, ProjectId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readOriginRemote } from "../../../cloud/cloudProjectGit.ts";
import { type DelegateTaskMcpInput, wantsSeats } from "../../../mcp/delegateTaskArgs.ts";
import type {
  DelegateSeatsMcpResult,
  DelegateTaskMcpResult,
  TaskStatusMcpResult,
} from "../../../mcp/delegationMcpTypes.ts";
import { linkedIssueRef } from "../../../mcp/delegationRows.ts";
import { findAgentIssue } from "../../../mcp/issueRefs.ts";
import type { McpSessionContext } from "../../../mcp/McpSessionRegistry.ts";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { errorMessage } from "../../../providers/guards.ts";
import { checkDelegationDepth, delegationDepth } from "../../agent/agentCrew.ts";
import { inIssueOrder, refuseSecondWorker } from "../../agent/issueWorkerGuard.ts";
import { reopenDelegationRow } from "../../agent/workerDelivery.ts";
import { promptIssueDescription, promptIssueTitle } from "../../agent/agentIssuePromptText.ts";
import {
  formatDelegationLink,
  readAgentIdForThread,
  readPendingThreadQuestionForDelegation,
  updateThreadQuestionRow,
} from "../../agent/agentWorkStore.ts";
import { AgentServiceError } from "../../agent/errors.ts";
import { readCallerProviderKind } from "../../antigravityOrchestration.ts";
import { EventBus } from "../../EventBus.ts";
import { GitService } from "../../GitService.ts";
import { ThreadService } from "../../ThreadService.ts";
import { readThreadById } from "../../threadStore.ts";
import { EnvironmentDirectory } from "../EnvironmentDirectory.ts";
import { EnvironmentTransport } from "./EnvironmentTransport.ts";
import { missingProjectMessage } from "./launchRejection.ts";
import { RemoteDelegationSupervisor } from "./RemoteDelegationSupervisor.ts";
import { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";
import { describeUnreachable, readRemoteMirror } from "./remoteMirror.ts";
import {
  deleteRemoteRequest,
  type PendingRequest,
  type RemoteDelegation,
  readRemoteDelegationById,
} from "./remoteDelegationStore.ts";

export const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

const projectTarget = Effect.fn("OutboundDelegations.projectTarget")(function* (
  input: DelegateTaskMcpInput,
  path: string,
): Effect.fn.Return<C.ProjectTarget, AgentServiceError> {
  if (input.projectId) return { kind: "id", projectId: ProjectId.make(input.projectId) };
  if (input.cwd) return { kind: "cwd", cwd: input.cwd, create: false };
  if (input.scratch) return { kind: "scratch" };
  const origin = yield* readOriginRemote(path);
  if (!origin)
    return yield* rejected(
      "No Git origin was found. Choose a remote projectId, cwd, or scratch: true.",
    );

  return { kind: "git-remote", cloudProjectId: origin.projectId };
});

const requireIssue = (db: Database, agentId: AgentId, ref: string) =>
  Effect.try({
    try: () => findAgentIssue(db, agentId, ref),
    catch: (error) => rejected(errorMessage(error)),
  });

/** An older linked machine sends neither field. */
const decodeDelivery = Schema.decodeUnknownSync(
  Schema.Struct({
    delivery: Schema.optionalKey(Schema.String),
    queuedMessages: Schema.optionalKey(Schema.Number),
  }),
);

const decodeTask = Schema.decodeUnknownSync(C.InboundDelegationTask);

export const makeOutboundDelegations = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const transport = yield* EnvironmentTransport;
  const directory = yield* EnvironmentDirectory;
  const client = yield* RemoteEnvironmentClient;
  const supervisor = yield* RemoteDelegationSupervisor;
  const git = yield* GitService;
  const { runs } = yield* ThreadService;

  const callerFor = Effect.fn("OutboundDelegations.callerFor")(function* (
    session: McpSessionContext,
  ) {
    const parent = readThreadById(db, session.threadId);
    if (!parent) return yield* rejected("The calling thread no longer exists.");
    const id = yield* transport.selfId();
    const caller: C.RemoteCaller = {
      environment: id ? { id, name: id } : null,
      threadId: parent.id,
      title: parent.title,
      runtimeMode: parent.runtimeMode,
      depth: delegationDepth(db, parent.id),
      providerKind: readCallerProviderKind(db, session) ?? parent.modelSelection.providerKind,
    };

    return caller;
  });

  const launch = Effect.fn("OutboundDelegations.launch")(function* (
    request: PendingRequest,
    payload: C.InboundDelegationInput,
  ) {
    const { environment, origin, requestId } = request;
    supervisor.begin(request);
    const result = yield* client
      .startInboundDelegation(environment.id, payload)
      .pipe(Effect.result);
    if (result._tag === "Success") return result.success;

    const { failure } = result;
    if (failure.status && failure.status < 500 && ![408, 409].includes(failure.status)) {
      deleteRemoteRequest(db, requestId);
      if (failure.status !== 400) return yield* failure;

      const resolved = yield* client
        .resolveProject(environment.id, payload.project)
        .pipe(Effect.option);
      return yield* rejected(
        resolved._tag === "Some" && resolved.value.kind === "unresolved"
          ? missingProjectMessage(environment, payload.project, resolved.value)
          : `No worker started: ${environment.name} rejected the request. ${failure.detail}`,
      );
    }

    const lookup = yield* client
      .listInboundDelegations(environment.id, { origin, requestId })
      .pipe(Effect.result);
    if (lookup._tag === "Failure") {
      return yield* rejected(
        `Start on ${environment.name} is unconfirmed. Scuttle will check again. Do not delegate the same task again.`,
      );
    }
    if (!lookup.success.length) {
      deleteRemoteRequest(db, requestId);
      return yield* failure;
    }

    return { workers: lookup.success, warnings: [], failures: [] };
  });

  const describe = (d: C.AgentDelegation) => ({
    delegationId: d.id,
    childThreadId: d.childThreadId,
    title: d.title,
    status: d.status,
    key: d.key,
    link: formatDelegationLink(d),
    providerId: d.modelSelection.providerId,
    model: d.modelSelection.model,
    ...omitUndefined({
      effort: d.modelSelection.effort,
      helperModels: d.modelSelection.helperModels,
      issue: linkedIssueRef(db, d.agentId, d.issueId),
      remote: d.remote,
      sync: d.remote?.sync,
    }),
  });

  const startRemoteDelegation = Effect.fn("OutboundDelegations.startRemoteDelegation")(function* (
    session: McpSessionContext,
    input: DelegateTaskMcpInput & { environmentId: C.EnvironmentId },
  ) {
    const environment = yield* directory.resolve(input.environmentId);
    if (!environment) return null;
    const caller = yield* callerFor(session);
    const update = rejected(
      `Update Scuttle on ${environment.name} to use cross-environment delegation.`,
    );
    const capabilities = yield* client
      .getCapabilities(environment.id, { callerProviderKind: caller.providerKind })
      .pipe(Effect.mapError((error) => (error.reason === "outdated" ? update : error)));
    if (!capabilities.features.includes("delegate")) return yield* update;

    const depthError = checkDelegationDepth(db, caller.threadId);
    if (depthError) return yield* rejected(depthError);
    yield* Effect.try({
      try: () =>
        runs.admitWorker(caller.threadId, {
          kind: input.kind ?? "task",
          role: input.role ?? "medium",
        }),
      catch: (error) => rejected(errorMessage(error)),
    });
    const parent = readThreadById(db, caller.threadId);
    if (!parent) return yield* rejected("The calling thread was deleted.");
    const source = db
      .query<{ path: string }, [string]>("SELECT path FROM projects WHERE id = ?")
      .get(parent.projectId);
    const project = yield* projectTarget(input, source?.path ?? parent.cwd);
    const warnings: C.InboundDelegationWarning[] = [];
    if (input.runtime !== "local") {
      const status = yield* git.status(parent.worktreePath ?? parent.cwd, {
        github: [],
        gitlab: [],
      });
      if (
        status.kind === "repo" &&
        (status.files.length || status.ahead > 0 || (!status.upstream && status.hasCommits))
      ) {
        warnings.push({
          code: "uncommitted_changes",
          message: `${environment.name} cannot see local edits or unpushed commits. Commit and push the required changes and update the remote checkout before relying on them.`,
        });
      }
    }

    const owner = session.agentId ?? readAgentIdForThread(db, caller.threadId);
    const agentId = owner ? AgentId.make(owner) : undefined;
    if (input.issueId && !agentId)
      return yield* rejected("This thread has no agent, so it has no issues. Leave out issueId.");
    const issue = agentId && input.issueId ? yield* requireIssue(db, agentId, input.issueId) : null;
    const brief = issue
      ? [
          input.brief,
          "",
          `Issue ${issue.key}: ${promptIssueTitle(issue)}`,
          ...promptIssueDescription({ ...issue, description: issue.description.slice(0, 4000) }),
        ].join("\n")
      : input.brief;
    const requestId = crypto.randomUUID();
    const request: PendingRequest = {
      requestId,
      parentThreadId: caller.threadId,
      environment,
      origin: caller.environment?.id ?? "remote",
      title: input.title,
      ...omitUndefined({
        agentId,
        issueId: issue?.id,
        batchId: wantsSeats(input) ? requestId : undefined,
      }),
    };
    const task = decodeTask({ ...input, brief });
    const launchAndAdopt = launch(request, { requestId, caller, task, project }).pipe(
      Effect.ensuring(Effect.sync(() => supervisor.finish(requestId))),
      Effect.map((result) => ({
        result,
        changes: supervisor.adopt(request, result.workers),
      })),
    );
    const dispatch = { ...input, issueId: issue?.id, parentThreadId: caller.threadId };
    const { result, changes } = yield* inIssueOrder(
      db,
      dispatch,
      refuseSecondWorker(db, issue, dispatch).pipe(Effect.andThen(launchAndAdopt)),
    );
    warnings.push(...result.warnings);
    const delegations: DelegateTaskMcpResult[] = changes.map(
      ({ updatedDelegation, updatedThread }) => ({
        ...describe(updatedDelegation),
        modelSource: input.providerId || input.model ? "arguments" : "remote",
        branch: updatedThread.branch,
        ...omitUndefined({ worktreePath: updatedThread.worktreePath }),
      }),
    );
    const notes = warnings.length ? { warnings } : {};
    if (wantsSeats(input))
      return {
        multiSeat: true,
        role: input.role,
        delegations,
        links: delegations.map((d) => d.link),
        failures: result.failures,
        ...notes,
      } satisfies DelegateSeatsMcpResult;
    if (!delegations[0])
      return yield* rejected("No worker started. Check the remote thread and provider.");

    return { ...delegations[0], ...notes } satisfies DelegateTaskMcpResult;
  });

  const getRemoteTaskStatus = Effect.fn("OutboundDelegations.getRemoteTaskStatus")(function* (
    local: RemoteDelegation,
  ) {
    if (local.status !== "canceled")
      yield* supervisor.refresh(local.remote.environment.id, local.id);
    const current = readRemoteDelegationById(db, local.id);
    if (!current) return yield* rejected("The delegated task was deleted.");
    const mirror = readRemoteMirror(db, current.id);
    const question = readPendingThreadQuestionForDelegation(db, current.id);

    return {
      ...describe(current),
      summary: current.resultSummary ?? null,
      startedAt: current.createdAt,
      ...omitUndefined({
        branch: mirror?.remoteThread?.branch,
        worktreePath: mirror?.remoteThread?.worktreePath,
      }),
      ...(question ? { question: { ...question, askedAt: question.createdAt } } : {}),
      pendingApprovals: mirror?.approvals.map(({ id, title, command, createdAt }) => ({
        approvalId: id,
        kind: "permission" as const,
        title,
        ...(command === undefined ? {} : { command }),
        requestedAt: createdAt,
      })),
    } satisfies TaskStatusMcpResult;
  });

  const updateTask = Effect.fn("OutboundDelegations.updateTask")(function* (
    session: McpSessionContext,
    local: RemoteDelegation,
    tool:
      | "scuttle_task_message"
      | "scuttle_task_steer"
      | "scuttle_task_answer"
      | "scuttle_task_approve",
    args: Record<string, unknown>,
  ) {
    const caller = yield* callerFor(session);
    const { id, remote } = local;
    const env = remote.environment.id;
    const version = supervisor.generation(id);
    const result = yield* client
      .orchestrate(env, { caller, tool, args: { ...args, delegationId: remote.delegationId } })
      .pipe(
        Effect.mapError((error) =>
          rejected(describeUnreachable(db, remote.environment, error).message),
        ),
      );
    if (result.kind === "error") return yield* rejected(result.message);
    const delivered = decodeDelivery(result.result);
    if (supervisor.generation(id) !== version)
      return { ...(yield* getRemoteTaskStatus(local)), ...delivered };
    supervisor.bump(id);

    if (tool === "scuttle_task_message") {
      const delegation = reopenDelegationRow(db, local);
      db.query(
        "DELETE FROM remote_outbox WHERE environment_id = ? AND kind = 'cancel' AND remote_id = ?",
      ).run(env, remote.delegationId);
      bus.publishSync({ kind: "agent.delegation.upserted", delegation });
    }
    if (tool === "scuttle_task_answer" && typeof args.answer === "string") {
      const pending = readPendingThreadQuestionForDelegation(db, id);
      if (pending) {
        const question = {
          ...pending,
          status: "answered" as const,
          answer: args.answer.trim(),
          answeredAt: new Date().toISOString(),
        };
        updateThreadQuestionRow(db, question);
        bus.publishSync({ kind: "agent.delegation.question.upserted", question });
      }
    }

    const status = yield* getRemoteTaskStatus(readRemoteDelegationById(db, id) ?? local);

    return { ...status, ...delivered };
  });

  return {
    db,
    client,
    transport,
    callerFor,
    startRemoteDelegation,
    getRemoteTaskStatus,
    cancelRemoteTask: supervisor.cancelRemoteTask,
    messageRemoteTask: (s: McpSessionContext, d: RemoteDelegation, args: Record<string, unknown>) =>
      updateTask(s, d, "scuttle_task_message", args),
    steerRemoteTask: (s: McpSessionContext, d: RemoteDelegation, args: Record<string, unknown>) =>
      updateTask(s, d, "scuttle_task_steer", args),
    approveRemoteTask: (s: McpSessionContext, d: RemoteDelegation, args: Record<string, unknown>) =>
      updateTask(s, d, "scuttle_task_approve", args),
    answerRemoteTask: (s: McpSessionContext, d: RemoteDelegation, args: Record<string, unknown>) =>
      updateTask(s, d, "scuttle_task_answer", args),
  };
});
